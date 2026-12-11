package storage

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/url"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/feature/s3/transfermanager"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
)

// r2Store is an S3-compatible object store: Cloudflare R2 for the main site,
// or OVH Object Storage for Ebox files.
type r2Store struct {
	backend    string
	client     *s3.Client
	presign    *s3.PresignClient
	bucket     string
	publicBase string
	presignTTL time.Duration
}

func newR2Store() (*r2Store, error) {
	return newS3Store("r2", "R2_", "auto")
}

// newOVHStore builds the Ebox file store from OVH_S3_* variables. OVH needs
// its real region (for example "sgp") in the signature.
func newOVHStore() (*r2Store, error) {
	return newS3Store("ovh", "OVH_S3_", common.GetEnvOrDefaultString("OVH_S3_REGION", "sgp"))
}

func newS3Store(backend, prefix, region string) (*r2Store, error) {
	endpoint := strings.TrimSpace(common.GetEnvOrDefaultString(prefix+"ENDPOINT", ""))
	bucket := strings.TrimSpace(common.GetEnvOrDefaultString(prefix+"BUCKET", ""))
	accessKey := strings.TrimSpace(common.GetEnvOrDefaultString(prefix+"ACCESS_KEY_ID", ""))
	secretKey := strings.TrimSpace(common.GetEnvOrDefaultString(prefix+"SECRET_ACCESS_KEY", ""))
	if endpoint == "" || bucket == "" || accessKey == "" || secretKey == "" {
		return nil, fmt.Errorf("%s: %sENDPOINT, %sBUCKET, %sACCESS_KEY_ID and %sSECRET_ACCESS_KEY are required", backend, prefix, prefix, prefix, prefix)
	}

	client := s3.New(s3.Options{
		Region:       region,
		BaseEndpoint: aws.String(endpoint),
		UsePathStyle: true,
		Credentials:  credentials.NewStaticCredentialsProvider(accessKey, secretKey, ""),
		// R2 rejects the default aws-chunked trailing checksums; only send when required.
		RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
		ResponseChecksumValidation: aws.ResponseChecksumValidationWhenRequired,
	})

	ttl := time.Duration(common.GetEnvOrDefault(prefix+"PRESIGN_TTL", 600)) * time.Second
	if ttl <= 0 {
		ttl = 600 * time.Second
	}

	return &r2Store{
		backend:    backend,
		client:     client,
		presign:    s3.NewPresignClient(client),
		bucket:     bucket,
		publicBase: strings.TrimRight(common.GetEnvOrDefaultString(prefix+"PUBLIC_BASE_URL", ""), "/"),
		presignTTL: ttl,
	}, nil
}

func (s *r2Store) Backend() string { return s.backend }

func (s *r2Store) inspectUpload(ctx context.Context, key string, size int64) ([]byte, error) {
	if _, err := cleanKey(key); err != nil {
		return nil, err
	}
	if size <= 0 || !strings.HasPrefix(key, DirectUploadPrefix) {
		return nil, errors.New("storage: not a create-only upload")
	}
	head, err := s.client.HeadObject(ctx, &s3.HeadObjectInput{Bucket: aws.String(s.bucket), Key: aws.String(key)})
	if err != nil {
		return nil, err
	}
	if aws.ToInt64(head.ContentLength) != size || aws.ToString(head.ETag) == "" {
		return nil, errors.New("uploaded size does not match intent or object has no ETag")
	}
	length := min(size, 512)
	out, err := s.client.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.bucket), Key: aws.String(key),
		Range: aws.String(fmt.Sprintf("bytes=0-%d", length-1)), IfMatch: head.ETag,
	})
	if err != nil {
		return nil, err
	}
	defer out.Body.Close()
	header := make([]byte, length)
	_, err = io.ReadFull(out.Body, header)
	return header, err
}

func (s *r2Store) snapshotUpload(ctx context.Context, source, destination string, size int64, contentType string) ([]byte, error) {
	if _, err := cleanKey(source); err != nil {
		return nil, err
	}
	if _, err := cleanKey(destination); err != nil {
		return nil, err
	}
	head, err := s.client.HeadObject(ctx, &s3.HeadObjectInput{Bucket: aws.String(s.bucket), Key: aws.String(source)})
	if err != nil {
		return nil, err
	}
	if aws.ToInt64(head.ContentLength) != size || aws.ToString(head.ETag) == "" {
		return nil, errors.New("uploaded size does not match intent or object has no ETag")
	}
	// Bind the copy to the inspected version: replaying the signed PUT between
	// HEAD and COPY must fail, not publish unchecked replacement bytes.
	_, err = s.client.CopyObject(ctx, &s3.CopyObjectInput{
		Bucket:            aws.String(s.bucket),
		Key:               aws.String(destination),
		CopySource:        aws.String(url.PathEscape(s.bucket + "/" + source)),
		CopySourceIfMatch: head.ETag,
		MetadataDirective: types.MetadataDirectiveReplace,
		ContentType:       aws.String(contentType),
	})
	if err != nil {
		return nil, err
	}
	// Read only the immutable destination's header. No full download, upload,
	// or temporary disk snapshot is needed on the application server.
	length := min(size, 512)
	out, err := s.client.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(destination),
		Range:  aws.String(fmt.Sprintf("bytes=0-%d", length-1)),
	})
	if err != nil {
		return nil, err
	}
	defer out.Body.Close()
	header := make([]byte, length)
	_, err = io.ReadFull(out.Body, header)
	return header, err
}

func (s *r2Store) Put(ctx context.Context, key string, r io.Reader, size int64, contentType string) error {
	clean, err := cleanKey(key)
	if err != nil {
		return err
	}
	// Small known payloads stay a single PutObject. Unknown or large bodies
	// stream through multipart upload so a finished 1080p/4K video is never
	// buffered in the API process.
	if size > 0 && size <= 8<<20 {
		if seeker, ok := r.(io.ReadSeeker); ok {
			in := &s3.PutObjectInput{
				Bucket:        aws.String(s.bucket),
				Key:           aws.String(clean),
				Body:          seeker,
				ContentLength: aws.Int64(size),
			}
			if contentType != "" {
				in.ContentType = aws.String(contentType)
			}
			_, err = s.client.PutObject(ctx, in)
			return err
		}
	}
	in := &transfermanager.UploadObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(clean),
		Body:   r,
	}
	if contentType != "" {
		in.ContentType = aws.String(contentType)
	}
	uploader := transfermanager.New(s.client, func(o *transfermanager.Options) {
		o.PartSizeBytes = 8 << 20
		o.Concurrency = 1
	})
	_, err = uploader.UploadObject(ctx, in)
	return err
}

func (s *r2Store) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	clean, err := cleanKey(key)
	if err != nil {
		return nil, err
	}
	out, err := s.client.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(clean),
	})
	if err != nil {
		return nil, err
	}
	return out.Body, nil
}

func (s *r2Store) Delete(ctx context.Context, key string) error {
	clean, err := cleanKey(key)
	if err != nil {
		return err
	}
	_, err = s.client.DeleteObject(ctx, &s3.DeleteObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(clean),
	})
	return err
}

func (s *r2Store) PresignGet(ctx context.Context, key string, ttl time.Duration) (string, error) {
	clean, err := cleanKey(key)
	if err != nil {
		return "", err
	}
	if ttl <= 0 {
		ttl = s.presignTTL
	}
	req, err := s.presign.PresignGetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(clean),
	}, s3.WithPresignExpires(ttl))
	if err != nil {
		return "", err
	}
	return req.URL, nil
}

func (s *r2Store) PresignPut(ctx context.Context, key, contentType string, ttl time.Duration) (string, error) {
	clean, err := cleanKey(key)
	if err != nil {
		return "", err
	}
	if ttl <= 0 {
		ttl = s.presignTTL
	}
	in := &s3.PutObjectInput{
		Bucket: aws.String(s.bucket),
		Key:    aws.String(clean),
	}
	if strings.HasPrefix(clean, DirectUploadPrefix) {
		in.IfNoneMatch = aws.String("*")
	}
	if contentType != "" {
		in.ContentType = aws.String(contentType)
	}
	req, err := s.presign.PresignPutObject(ctx, in, s3.WithPresignExpires(ttl))
	if err != nil {
		return "", err
	}
	return req.URL, nil
}

func (s *r2Store) PublicURL(key string) (string, bool) {
	clean, err := cleanKey(key)
	if err != nil {
		return "", false
	}
	if s.publicBase == "" || !IsPublicKey(clean) {
		return "", false
	}
	return fmt.Sprintf("%s/%s", s.publicBase, clean), true
}
