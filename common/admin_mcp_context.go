package common

import "context"

// Admin MCP runs console API routes in-process on behalf of an authorized
// administrator. Only server code can put these values on a request context,
// so a client can never claim either of them.

type adminMCPActorKey struct{}
type adminMCPProbeKey struct{}

// WithAdminMCPActor marks an in-process request as made by this admin.
func WithAdminMCPActor(ctx context.Context, userID int) context.Context {
	return context.WithValue(ctx, adminMCPActorKey{}, userID)
}

// AdminMCPActor returns the admin an in-process Admin MCP request runs as.
func AdminMCPActor(ctx context.Context) (int, bool) {
	userID, ok := ctx.Value(adminMCPActorKey{}).(int)
	return userID, ok && userID > 0
}

// WithAdminMCPProbe marks a request that only reports its route's handler
// chain into names; no handler of the route runs.
func WithAdminMCPProbe(ctx context.Context, names *[]string) context.Context {
	return context.WithValue(ctx, adminMCPProbeKey{}, names)
}

// AdminMCPProbe returns where a probe request reports its handler chain.
func AdminMCPProbe(ctx context.Context) *[]string {
	names, _ := ctx.Value(adminMCPProbeKey{}).(*[]string)
	return names
}
