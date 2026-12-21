import assert from 'node:assert/strict'
import { test } from 'node:test'

import { contributions, grossFromNet, netFromGross, pit, PayrollInputError } from './payroll.ts'
import { PolicyGap } from './policy.ts'

// Expected values are worked out by hand from the published rates:
// employee BHXH 8%, BHYT 1.5%, BHTN 1%; employer 3% + 0.5% + 14% + BHYT 3% + BHTN 1%, union fee 2%.
// Base salary 2,340,000 until 30/6/2026 and 2,530,000 from 1/7/2026 (cap 20×: 46,800,000 / 50,600,000).
// Region I minimum wage 4,960,000 in 2025, 5,310,000 in 2026; region IV 3,700,000 in 2026 (BHTN cap 20×).
// Family deduction 11,000,000 + 4,400,000 per dependent in 2025; 15,500,000 + 6,200,000 from 2026.

const amounts = (lines: { key: string; amount: number }[]) => Object.fromEntries(lines.map((line) => [line.key, line.amount]))

test('a Vietnamese employee below every cap pays 10.5% and owes no PIT once 2026 family deductions apply', () => {
  const slip = netFromGross({ period: '2026-03', gross: 20_000_000, region: 1, nationality: 'vn', dependents: 1 })
  // 8% of 20,000,000 = 1,600,000; 1.5% = 300,000; 1% = 200,000.
  assert.deepEqual(amounts(slip.contributions.employee), { bhxh: 1_600_000, bhyt: 300_000, bhtn: 200_000 })
  assert.equal(slip.contributions.employee_total, 2_100_000)
  // 20,000,000 − 2,100,000 − 15,500,000 − 6,200,000 < 0, so nothing is assessable.
  assert.equal(slip.pit.assessable, 0)
  assert.equal(slip.pit.tax, 0)
  assert.equal(slip.net, 17_900_000)
  // Employer: 600,000 + 100,000 + 2,800,000 + 600,000 + 200,000 + union 400,000 = 4,700,000.
  assert.deepEqual(amounts(slip.contributions.employer), {
    employer_sickness_maternity: 600_000,
    employer_accident: 100_000,
    employer_retirement: 2_800_000,
    employer_bhyt: 600_000,
    employer_bhtn: 200_000,
    union_fee: 400_000,
  })
  assert.equal(slip.employer_cost, 24_700_000)
})

test('the same pay in December 2025 uses the old family deduction and the seven-band table', () => {
  const slip = netFromGross({ period: '2025-12', gross: 20_000_000, region: 1, nationality: 'vn', dependents: 1 })
  assert.equal(slip.contributions.employee_total, 2_100_000)
  // 20,000,000 − 2,100,000 − 11,000,000 − 4,400,000 = 2,500,000 at 5% = 125,000.
  assert.equal(slip.pit.assessable, 2_500_000)
  assert.equal(slip.pit.tax, 125_000)
  assert.equal(slip.net, 17_775_000)
  assert.equal(slip.contributions.ui_cap, 99_200_000)
})

test('social and health insurance stop at 20× the base salary, which rises in July 2026', () => {
  const june = netFromGross({ period: '2026-06', gross: 60_000_000, region: 1, nationality: 'vn' })
  // Cap 46,800,000: BHXH 3,744,000, BHYT 702,000; BHTN on 60,000,000 (cap 106,200,000) = 600,000.
  assert.equal(june.contributions.si_cap, 46_800_000)
  assert.deepEqual(amounts(june.contributions.employee), { bhxh: 3_744_000, bhyt: 702_000, bhtn: 600_000 })
  // 60,000,000 − 5,046,000 − 15,500,000 = 39,454,000: 500,000 + 2,000,000 + 9,454,000 × 20% (1,890,800).
  assert.equal(june.pit.tax, 4_390_800)
  assert.equal(june.net, 50_563_200)

  const july = netFromGross({ period: '2026-07', gross: 60_000_000, region: 1, nationality: 'vn' })
  // Cap 50,600,000: BHXH 4,048,000, BHYT 759,000, BHTN 600,000 = 5,407,000.
  assert.equal(july.contributions.si_cap, 50_600_000)
  assert.deepEqual(amounts(july.contributions.employee), { bhxh: 4_048_000, bhyt: 759_000, bhtn: 600_000 })
  // 60,000,000 − 5,407,000 − 15,500,000 = 39,093,000: 500,000 + 2,000,000 + 1,818,600.
  assert.deepEqual(july.pit.bands.map((band) => band.amount), [500_000, 2_000_000, 1_818_600])
  assert.equal(july.pit.tax, 4_318_600)
  assert.equal(july.net, 50_274_400)
  // Employer: 1,518,000 + 253,000 + 7,084,000 + 1,518,000 + 600,000 + union 1,012,000 = 11,985,000.
  assert.equal(july.contributions.employer_total, 11_985_000)
  assert.equal(july.employer_cost, 71_985_000)
})

test('unemployment insurance is capped by the region’s minimum wage', () => {
  const regionFour = contributions({ period: '2026-03', gross: 100_000_000, region: 4, nationality: 'vn' })
  // 20 × 3,700,000 = 74,000,000, so BHTN is 740,000.
  assert.equal(regionFour.ui_cap, 74_000_000)
  assert.equal(amounts(regionFour.employee).bhtn, 740_000)
  const regionOne = contributions({ period: '2026-03', gross: 100_000_000, region: 1, nationality: 'vn' })
  // 20 × 5,310,000 = 106,200,000 is above the salary, so BHTN is 1% of 100,000,000.
  assert.equal(amounts(regionOne.employee).bhtn, 1_000_000)
})

test('a resident foreign employee pays social and health insurance but no unemployment insurance', () => {
  const slip = netFromGross({ period: '2026-03', gross: 80_000_000, region: 1, nationality: 'foreign' })
  assert.deepEqual(amounts(slip.contributions.employee), { bhxh: 3_744_000, bhyt: 702_000 })
  assert.ok(!slip.contributions.employer.some((line) => line.key === 'employer_bhtn'))
  // 80,000,000 − 4,446,000 − 15,500,000 = 60,054,000: 500,000 + 2,000,000 + 6,000,000 + 54,000 × 30% (16,200).
  assert.equal(slip.pit.tax, 8_516_200)
  assert.equal(slip.net, 67_037_800)
  // 1,404,000 + 234,000 + 6,552,000 + 1,404,000 + union 936,000.
  assert.equal(slip.contributions.employer_total, 10_530_000)
})

test('a non-resident pays a flat 20% of taxable pay without deductions', () => {
  const uninsured = netFromGross({ period: '2026-03', gross: 50_000_000, region: 1, nationality: 'foreign', resident: false, insured: false, dependents: 2 })
  assert.equal(uninsured.contributions.employee_total, 0)
  assert.equal(uninsured.contributions.employer_total, 0)
  assert.equal(uninsured.pit.tax, 10_000_000)
  assert.equal(uninsured.net, 40_000_000)
  // Insurance is still withheld, but it does not reduce a non-resident's tax.
  const insured = netFromGross({ period: '2026-03', gross: 50_000_000, region: 1, nationality: 'foreign', resident: false })
  assert.equal(insured.contributions.employee_total, 4_446_000)
  assert.equal(insured.pit.tax, 10_000_000)
  assert.equal(insured.net, 35_554_000)
})

test('PIT bands under the 2025 and 2026 tables', () => {
  // 2025: 50,000,000 − 11,000,000 = 39,000,000 → 250,000 + 500,000 + 1,200,000 + 2,800,000 + 1,750,000.
  assert.equal(pit({ period: '2025-06', taxable_income: 50_000_000, dependents: 0, resident: true }).tax, 6_500_000)
  // 2026: 120,000,000 − 15,500,000 − 2 × 6,200,000 = 92,100,000 → 500,000 + 2,000,000 + 6,000,000 + 32,100,000 × 30%.
  const tax = pit({ period: '2026-09', taxable_income: 120_000_000, dependents: 2, resident: true })
  assert.equal(tax.assessable, 92_100_000)
  assert.equal(tax.tax, 18_130_000)
})

test('non-taxable allowances are left out of PIT but stay in pay', () => {
  // Taxable 25,000,000 − 2,100,000 insurance on the 20,000,000 contribution salary − 15,500,000 = 7,400,000 at 5% = 370,000.
  const slip = netFromGross({ period: '2026-03', gross: 26_000_000, non_taxable: 1_000_000, contribution_salary: 20_000_000, region: 1, nationality: 'vn' })
  assert.equal(slip.pit.tax, 370_000)
  assert.equal(slip.net, 26_000_000 - 2_100_000 - 370_000)
})

test('each line rounds to the nearest đồng, halves up', () => {
  // 1.5% of 1,100 is 16.5 → 17; 8% is 88; 1% is 11.
  const paid = contributions({ period: '2026-03', gross: 1_100, region: 1, nationality: 'vn' })
  assert.deepEqual(amounts(paid.employee), { bhxh: 88, bhyt: 17, bhtn: 11 })
  assert.ok(paid.notes.some((note) => note.includes('below the region 1 minimum wage')))
  // 8% of 12,345,678 = 987,654.24 → 987,654; 1.5% = 185,185.17 → 185,185; 1% = 123,456.78 → 123,457.
  const odd = contributions({ period: '2026-03', gross: 12_345_678, region: 2, nationality: 'vn' })
  assert.deepEqual(amounts(odd.employee), { bhxh: 987_654, bhyt: 185_185, bhtn: 123_457 })
})

test('gross from net finds the gross pay that the forward calculation turns into that net', () => {
  // 19,999,999 gives 17,899,999 (contributions still round to 2,100,000), so 20,000,000 is the smallest.
  assert.equal(grossFromNet({ period: '2026-03', net: 17_900_000, region: 1, nationality: 'vn', dependents: 1 }).gross, 20_000_000)
  assert.equal(grossFromNet({ period: '2026-07', net: 50_274_400, region: 1, nationality: 'vn' }).gross, 60_000_000)
})

test('periods the policy table does not cover and bad input are refused, not guessed', () => {
  assert.throws(() => contributions({ period: '2021-01', gross: 10_000_000, region: 1, nationality: 'vn' }), PolicyGap)
  assert.throws(() => contributions({ period: '2026-13', gross: 10_000_000, region: 1, nationality: 'vn' }), PayrollInputError)
  assert.throws(() => contributions({ period: '2026-01', gross: -1, region: 1, nationality: 'vn' }), PayrollInputError)
  assert.throws(() => pit({ period: '2026-01', taxable_income: 1, dependents: 1.5, resident: true }), PayrollInputError)
})
