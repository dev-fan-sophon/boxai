package computeruse

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/yetone/magpie/internal/edit"
)

// The two actions that let Ebox read a system inside the company's network,
// such as an ERP with no address on the internet. The person allows one
// address here, once; requests to any other address are refused.
const (
	actionAllowSystem   = "system_allow"
	actionSystemRequest = "system_request"
)

// Why a system could not be read, for Ebox to word.
const (
	codeNotAllowed  = "not_allowed"
	codeUnreachable = "unreachable"
	codeCertificate = "certificate"
	codeTooLarge    = "too_large"
)

const (
	systemTimeout     = 55 * time.Second
	maxSystemAnswer   = 8 << 20 // base64 of it stays under Ebox's 12 MB limit
	maxSystemRequests = 4       // at once; more wait their turn
)

// System is an address in the company's network that Ebox may read through
// this computer.
type System struct {
	Origin string `json:"origin"`
	// Cert is the SHA-256 of the certificate it showed when it was allowed,
	// kept when no known authority signed it. Another one is refused.
	Cert string    `json:"cert,omitempty"`
	At   time.Time `json:"at"`
	// Used is the last time it answered since Connect started.
	Used time.Time `json:"used,omitzero"`
}

// Systems is the allowed addresses, in one file on this computer.
type Systems struct {
	Path string

	mu   sync.Mutex
	used map[string]time.Time
}

// read fails when the file can't be read, so that a damaged list allows nothing.
func (s *Systems) read() ([]System, error) {
	b, err := os.ReadFile(s.Path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var list []System
	return list, json.Unmarshal(b, &list)
}

// List is what the Account tab shows.
func (s *Systems) List() ([]System, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	list, err := s.read()
	for i := range list {
		list[i].Used = s.used[list[i].Origin]
	}
	return list, err
}

func (s *Systems) find(origin string) (System, bool, error) {
	list, err := s.List()
	at := slices.IndexFunc(list, func(one System) bool { return one.Origin == origin })
	if err != nil || at < 0 {
		return System{}, false, err
	}
	return list[at], true, nil
}

func (s *Systems) change(f func([]System) []System) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	list, err := s.read()
	if err != nil {
		return err
	}
	b, err := json.MarshalIndent(f(list), "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(s.Path), 0o700); err != nil {
		return err
	}
	return edit.WriteAtomic(s.Path, b)
}

func without(origin string) func([]System) []System {
	return func(list []System) []System {
		return slices.DeleteFunc(list, func(one System) bool { return one.Origin == origin })
	}
}

func (s *Systems) add(one System) error {
	return s.change(func(list []System) []System { return append(without(one.Origin)(list), one) })
}

// Forget takes back the permission for one address.
func (s *Systems) Forget(origin string) error { return s.change(without(origin)) }

// Clear takes back every permission: the next person to pair allows their own.
func (s *Systems) Clear() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.Remove(s.Path); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

func (s *Systems) noteUsed(origin string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.used == nil {
		s.used = map[string]time.Time{}
	}
	s.used[origin] = time.Now()
}

// systemURL parses an address and gives its origin, spelled one way.
func systemURL(raw any) (*url.URL, string, bool) {
	text, _ := raw.(string)
	u, err := url.Parse(text)
	if err != nil || u.Scheme != "http" && u.Scheme != "https" || u.Hostname() == "" || u.User != nil {
		return nil, "", false
	}
	host, port := strings.ToLower(u.Hostname()), u.Port()
	switch {
	case port != "" && port != map[string]string{"http": "80", "https": "443"}[u.Scheme]:
		host = net.JoinHostPort(host, port)
	case strings.Contains(host, ":"):
		host = "[" + host + "]"
	}
	return u, u.Scheme + "://" + host, true
}

func fingerprint(c *x509.Certificate) string {
	sum := sha256.Sum256(c.Raw)
	return hex.EncodeToString(sum[:])
}

// probe reaches the address and gives its certificate's fingerprint when no
// known authority vouches for it, as on most on-site servers.
func probe(ctx context.Context, u *url.URL) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	port := u.Port()
	if port == "" {
		port = map[string]string{"http": "80", "https": "443"}[u.Scheme]
	}
	address := net.JoinHostPort(u.Hostname(), port)
	if u.Scheme == "http" {
		conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", address)
		if err == nil {
			_ = conn.Close()
		}
		return "", err
	}
	conn, err := (&tls.Dialer{}).DialContext(ctx, "tcp", address)
	if err == nil {
		return "", conn.Close()
	}
	var untrusted *tls.CertificateVerificationError
	if !errors.As(err, &untrusted) || len(untrusted.UnverifiedCertificates) == 0 {
		return "", err
	}
	return fingerprint(untrusted.UnverifiedCertificates[0]), nil
}

var errOtherCertificate = errors.New("the system shows another certificate than the one allowed")

func (one System) client() *http.Client {
	transport := &http.Transport{DisableKeepAlives: true}
	if one.Cert != "" {
		transport.TLSClientConfig = &tls.Config{
			// The certificate is held to the one the person allowed instead.
			InsecureSkipVerify: true,
			VerifyConnection: func(state tls.ConnectionState) error {
				if len(state.PeerCertificates) == 0 || fingerprint(state.PeerCertificates[0]) != one.Cert {
					return errOtherCertificate
				}
				return nil
			},
		}
	}
	return &http.Client{
		Transport: transport,
		// A redirect could lead to an address nobody allowed.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

// allowSystem asks the person whether Ebox may read one address through
// this computer, and keeps a yes until it is taken back.
func (s *Service) allowSystem(ctx context.Context, cmd Command) Result {
	u, origin, ok := systemURL(cmd.Args["url"])
	if !ok {
		return Result{Error: "The address is not one a system can have."}
	}
	one, known, err := s.Systems.find(origin)
	if err != nil {
		return Result{Error: "This computer's list of allowed systems can't be read."}
	}
	cert, err := probe(ctx, u)
	if err != nil {
		return Result{Code: codeUnreachable, Error: "This computer can't reach the address."}
	}
	// A new certificate on a known address is a new question.
	if known && one.Cert == cert {
		return Result{OK: true}
	}
	reason := ReasonSystem
	if cert != "" {
		reason = ReasonSystemCert
	}
	name, _ := cmd.Args["name"].(string)
	d := s.Gate.Ask(ctx, Prompt{ID: cmd.ID, ThreadID: cmd.ThreadID, Action: cmd.Action, Step: name, Summary: origin, Reason: reason})
	if ctx.Err() != nil {
		return Result{Stopped: true, Error: "The person stopped this."}
	}
	if d == Deny {
		return Result{Denied: true, Error: "The person did not allow this address on their computer."}
	}
	if err := s.Systems.add(System{Origin: origin, Cert: cert, At: time.Now()}); err != nil {
		return Result{Error: "This computer couldn't keep the permission."}
	}
	return Result{OK: true}
}

// requestSystem passes one of Ebox's requests on to an allowed address.
func (s *Service) requestSystem(ctx context.Context, cmd Command) Result {
	u, origin, ok := systemURL(cmd.Args["url"])
	if !ok {
		return Result{Code: codeNotAllowed, Error: "The address is not one a system can have."}
	}
	one, known, err := s.Systems.find(origin)
	if err != nil || !known {
		return Result{Code: codeNotAllowed, Error: "The person has not allowed this address on their computer."}
	}
	method, _ := cmd.Args["method"].(string)
	if method != http.MethodGet && method != http.MethodPost {
		return Result{Error: "The method is not one a system is read with."}
	}
	body, _ := cmd.Args["body"].(string)
	ctx, cancel := context.WithTimeout(ctx, systemTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, u.String(), strings.NewReader(body))
	if err != nil {
		return Result{Error: "The request could not be made."}
	}
	headers, _ := cmd.Args["headers"].(map[string]any)
	for name, value := range headers {
		if text, ok := value.(string); ok {
			req.Header.Set(name, text)
		}
	}
	// Errors name the address with its query, so only their kind goes back.
	resp, err := one.client().Do(req)
	if err != nil {
		var untrusted *tls.CertificateVerificationError
		if errors.Is(err, errOtherCertificate) || errors.As(err, &untrusted) {
			return Result{Code: codeCertificate, Error: errOtherCertificate.Error()}
		}
		return Result{Code: codeUnreachable, Error: "This computer can't reach the address."}
	}
	defer resp.Body.Close()
	answer, err := io.ReadAll(io.LimitReader(resp.Body, maxSystemAnswer+1))
	if err != nil {
		return Result{Code: codeUnreachable, Error: "The system's answer was cut off."}
	}
	if len(answer) > maxSystemAnswer {
		return Result{Code: codeTooLarge, Error: "The system's answer is too large."}
	}
	s.Systems.noteUsed(origin)
	return Result{OK: true, Status: resp.StatusCode, Cookies: resp.Header.Values("Set-Cookie"), Body: base64.StdEncoding.EncodeToString(answer)}
}
