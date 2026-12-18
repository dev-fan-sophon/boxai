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

// AdminMCPRouteProbe is what a probe request learns about its route: the
// handler chain, and the permission its RequirePermission demands, if any.
type AdminMCPRouteProbe struct {
	Path       string
	Names      []string
	Resource   string
	Action     string
	Permission bool
}

// WithAdminMCPProbe marks a request that only reports its route into probe;
// no handler of the route runs.
func WithAdminMCPProbe(ctx context.Context, probe *AdminMCPRouteProbe) context.Context {
	return context.WithValue(ctx, adminMCPProbeKey{}, probe)
}

// AdminMCPProbe returns where a probe request reports its route.
func AdminMCPProbe(ctx context.Context) *AdminMCPRouteProbe {
	probe, _ := ctx.Value(adminMCPProbeKey{}).(*AdminMCPRouteProbe)
	return probe
}
