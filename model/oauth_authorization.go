package model

// OAuthAuthorization is one browser approval in BoxAI's authorization code
// flow with PKCE (S256). BoxAI Connect, the user MCP and the Admin MCP all use
// it; Audience keeps them apart, so a request or code made for one product is
// never found by another. Secrets are stored only as SHA-256 hashes.
type OAuthAuthorization struct {
	ID            string  `gorm:"type:varchar(64);primaryKey"`
	Audience      string  `gorm:"type:varchar(16);not null;index"`
	ClientIDHash  string  `gorm:"type:varchar(64);not null"`
	ClientName    string  `gorm:"type:varchar(100)"`
	RedirectURI   string  `gorm:"type:varchar(512);not null"`
	CodeChallenge string  `gorm:"type:varchar(64);not null"`
	State         string  `gorm:"type:varchar(512)"`
	Status        string  `gorm:"type:varchar(16);not null"`
	UserID        int     `gorm:"index"`
	CodeHash      *string `gorm:"type:varchar(64);uniqueIndex"`
	ExpiresAt     int64   `gorm:"index"`
}
