package controller

import (
	"testing"

	"github.com/dev-fan-sophon/boxai/model"
	"github.com/stretchr/testify/assert"
)

// The document sandbox rejects input names that do not start with an ASCII letter or digit, so
// attachments named in Chinese or Vietnamese must still map to a name it accepts.
func TestDocumentInputNameStartsWithLetterOrDigit(t *testing.T) {
	cases := map[string]string{
		"工作规划2026(HRBP).xlsx":          "input____2026_HRBP_.xlsx",
		"【模板】转正述职PPT-202506-v2.0.pptx": "input________PPT-202506-v2.0.pptx",
		".env":        "input.env",
		"-data.csv":   "input-data.csv",
		"report.docx": "report.docx",
	}
	for name, want := range cases {
		got := documentInputName(&model.PlaygroundAsset{Name: name})
		assert.Equal(t, want, got, name)
	}
}
