package boxai

import (
	"context"
	"errors"
)

// deviceKey holds the Ebox device token this computer got when the person
// paired it for computer use (internal/computeruse).
const deviceKey = "ebox_device"

// BeforeLogout runs before signing out, while the BoxAI session and the
// device token are still there: computer use revokes its token in Ebox.
var BeforeLogout func(context.Context)

// DeviceToken is the saved device token, or "" when this computer is not
// paired. A vault that can't be read is an error, never "not paired".
func DeviceToken(ctx context.Context) (string, error) { return defaultClient.deviceToken(ctx) }
func SetDeviceToken(ctx context.Context, token string) error {
	return defaultClient.vaultOp(func() error { return defaultClient.vault.Set(ctx, deviceKey, token) })
}
func ClearDeviceToken(ctx context.Context) error {
	return defaultClient.vaultOp(func() error {
		if err := defaultClient.vault.Delete(ctx, deviceKey); err != nil && !errors.Is(err, errMissing) {
			return err
		}
		return nil
	})
}

func (c *Client) deviceToken(ctx context.Context) (string, error) {
	var token string
	err := c.vaultOp(func() error {
		t, err := c.vault.Get(ctx, deviceKey)
		if errors.Is(err, errMissing) {
			return nil
		}
		token = t
		return err
	})
	return token, err
}

func (c *Client) vaultOp(op func() error) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := op(); err != nil {
		return ErrVaultUnavailable
	}
	return nil
}
