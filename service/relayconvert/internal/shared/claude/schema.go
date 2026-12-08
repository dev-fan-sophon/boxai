package claude

import (
	"reflect"
	"slices"
	"sort"
)

var topLevelUnionKeys = []string{"oneOf", "anyOf", "allOf"}

func FunctionParametersToInputSchema(parameters any) map[string]any {
	params, _ := parameters.(map[string]any)
	schema := make(map[string]any, len(params)+2)
	hasUnion := false
	for key, value := range params {
		if slices.Contains(topLevelUnionKeys, key) {
			hasUnion = true
			continue
		}
		schema[key] = value
	}
	if hasUnion {
		flattenTopLevelUnion(params, schema)
		return schema
	}
	if schema["type"] == nil {
		schema["type"] = "object"
	}
	if schema["properties"] == nil {
		schema["properties"] = map[string]any{}
	}
	return schema
}

// flattenTopLevelUnion merges top-level oneOf, anyOf, and allOf branches into a
// single object schema accepted by Claude:
//   - properties across the root and all branches are merged; differing schemas
//     for the same property become a nested anyOf of distinct variants;
//   - required keeps root entries plus branch unions for allOf and branch
//     intersections for oneOf/anyOf;
//   - union keywords are stripped and type/properties are normalized.
func flattenTopLevelUnion(params map[string]any, schema map[string]any) {
	variants := map[string][]any{}
	addProperties := func(object map[string]any) {
		props, ok := object["properties"].(map[string]any)
		if !ok {
			return
		}
		keys := make([]string, 0, len(props))
		for name := range props {
			keys = append(keys, name)
		}
		sort.Strings(keys)
		for _, name := range keys {
			value := props[name]
			existing := variants[name]
			if !slices.ContainsFunc(existing, func(other any) bool {
				return reflect.DeepEqual(other, value)
			}) {
				variants[name] = append(existing, value)
			}
		}
	}

	required := extractStringSlice(params["required"])
	addProperties(params)
	for _, key := range topLevelUnionKeys {
		branches, ok := extractSchemaBranches(params[key])
		if !ok {
			continue
		}
		var branchRequired []string
		first := true
		for _, branch := range branches {
			addProperties(branch)
			branchNames := extractStringSlice(branch["required"])
			switch {
			case key == "allOf":
				branchRequired = appendMissing(branchRequired, branchNames...)
			case first:
				branchRequired = branchNames
			default:
				branchRequired = slices.DeleteFunc(branchRequired, func(name string) bool {
					return !slices.Contains(branchNames, name)
				})
			}
			first = false
		}
		required = appendMissing(required, branchRequired...)
	}

	properties := make(map[string]any, len(variants))
	for name, schemas := range variants {
		if len(schemas) == 1 {
			properties[name] = schemas[0]
		} else {
			properties[name] = map[string]any{"anyOf": schemas}
		}
	}

	schema["type"] = "object"
	schema["properties"] = properties
	if len(required) == 0 {
		delete(schema, "required")
	} else {
		schema["required"] = required
	}
}

func extractSchemaBranches(raw any) ([]map[string]any, bool) {
	switch typed := raw.(type) {
	case []map[string]any:
		return typed, true
	case []any:
		branches := make([]map[string]any, 0, len(typed))
		for _, item := range typed {
			if branch, ok := item.(map[string]any); ok {
				branches = append(branches, branch)
			}
		}
		return branches, true
	default:
		return nil, false
	}
}

func extractStringSlice(raw any) []string {
	switch typed := raw.(type) {
	case []string:
		return appendMissing(nil, typed...)
	case []any:
		var values []string
		for _, item := range typed {
			if s, ok := item.(string); ok {
				values = appendMissing(values, s)
			}
		}
		return values
	default:
		return nil
	}
}

func appendMissing(values []string, items ...string) []string {
	for _, item := range items {
		if !slices.Contains(values, item) {
			values = append(values, item)
		}
	}
	return values
}

