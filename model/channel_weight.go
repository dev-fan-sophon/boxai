package model

import "math/rand"

// effectiveWeights applies the one weight rule shared by every channel
// selection path: a member's share is proportional to its weight, negative
// weights count as zero, and when every weight is zero the members share
// traffic equally. A zero weight next to a positive one receives no traffic.
func effectiveWeights(weights []int) ([]int, int) {
	effective := make([]int, len(weights))
	total := 0
	for i, weight := range weights {
		effective[i] = max(weight, 0)
		total += effective[i]
	}
	if total == 0 {
		for i := range effective {
			effective[i] = 1
		}
		total = len(effective)
	}
	return effective, total
}

// PickWeighted draws an index of weights under the shared weight rule. It
// returns -1 when weights is empty.
func PickWeighted(weights []int) int {
	if len(weights) == 0 {
		return -1
	}
	effective, total := effectiveWeights(weights)
	draw := rand.Intn(total)
	for i, weight := range effective {
		draw -= weight
		if draw < 0 {
			return i
		}
	}
	return len(effective) - 1
}

// WeightShares returns the traffic share of each entry of weights under the
// shared weight rule; the shares sum to 1 unless weights is empty.
func WeightShares(weights []int) []float64 {
	shares := make([]float64, len(weights))
	if len(weights) == 0 {
		return shares
	}
	effective, total := effectiveWeights(weights)
	for i, weight := range effective {
		shares[i] = float64(weight) / float64(total)
	}
	return shares
}
