package model

// MCPAuthorization is one browser sign-in of an MCP client (OAuth 2.1
// authorization code with PKCE). Secrets are stored only as SHA-256 hashes.
type MCPAuthorization struct {
	ID            string  `gorm:"type:varchar(64);primaryKey"`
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
