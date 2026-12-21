/**
 * Vietnam payroll policy: every rate, deduction, cap input and floor that
 * payroll.ts uses, versioned by the dates it is in force and tied to the
 * document that sets it. A period takes the entry in force on its first
 * day. Entries checked against the official text are `verified: true`;
 * the others say why not, and the calculator reports them as unverified.
 *
 * Amounts are VND per month; rates are basis points (1% = 100).
 */

export type PolicySource = {
  /** Document number and the article, e.g. "Luật 41/2024/QH15, Điều 33". */
  document: string
  url: string
}

export type PolicyEntry<T> = {
  effective_from: string
  /** Last day in force, inclusive; open-ended when absent. */
  effective_to?: string
  value: T
  sources: PolicySource[]
  verified: boolean
  note?: string
}

export type Region = 1 | 2 | 3 | 4

/** Monthly progressive PIT brackets: the upper bound of each band (null for the top one) and its rate. */
export type Bracket = { upto: number | null; rate_bp: number }

export type InsuranceRates = {
  employee: { bhxh: number; bhyt: number; bhtn: number }
  employer: { sickness_maternity: number; accident: number; retirement: number; bhyt: number; bhtn: number }
}

const VBPL_PIT_2025 = 'https://vbpl.vn/van-ban/chi-tiet/luat-thue-thu-nhap-ca-nhan-so-109-2025-qh15--187045'
const VBPL_SI_2024 = 'https://vbpl.vn/van-ban/chi-tiet/luat-bao-hiem-xa-hoi-so-41-2024-qh15--175027'
const VBPL_EMPLOYMENT_2025 = 'https://vbpl.vn/van-ban/chi-tiet/luat-viec-lam-so-74-2025-qh15--179273'
const GDT_PIT_2026 = 'https://www.gdt.gov.vn/wps/wcm/connect/gdt%2Bcontent/sa_gdt/sa_news/sa_news_tax/2026/thang%2B3/2056621e-e25e-4280-8b21-8ef548ff639e'
const search = (number: string) => `https://vbpl.vn/van-ban/trung-uong?keyword=${encodeURIComponent(number)}`

/** Resident PIT on employment income, by month. */
export const PIT_RESIDENT_BRACKETS: PolicyEntry<Bracket[]>[] = [
  {
    effective_from: '2009-01-01',
    effective_to: '2025-12-31',
    value: [
      { upto: 5_000_000, rate_bp: 500 },
      { upto: 10_000_000, rate_bp: 1000 },
      { upto: 18_000_000, rate_bp: 1500 },
      { upto: 32_000_000, rate_bp: 2000 },
      { upto: 52_000_000, rate_bp: 2500 },
      { upto: 80_000_000, rate_bp: 3000 },
      { upto: null, rate_bp: 3500 },
    ],
    sources: [
      { document: 'Luật Thuế TNCN 04/2007/QH12, Điều 22', url: search('04/2007/QH12') },
      { document: 'Tổng cục Thuế: kỳ quyết toán 2025 áp dụng biểu 7 bậc', url: GDT_PIT_2026 },
    ],
    verified: true,
    note: 'Seven bands for tax periods up to 2025, as the tax authority confirms for the 2025 settlement.',
  },
  {
    effective_from: '2026-01-01',
    value: [
      { upto: 10_000_000, rate_bp: 500 },
      { upto: 30_000_000, rate_bp: 1000 },
      { upto: 60_000_000, rate_bp: 2000 },
      { upto: 100_000_000, rate_bp: 3000 },
      { upto: null, rate_bp: 3500 },
    ],
    sources: [
      { document: 'Luật Thuế TNCN 109/2025/QH15, Điều 9 và Điều 29 khoản 2', url: VBPL_PIT_2025 },
      { document: 'Tổng cục Thuế: kỳ tính thuế 2026 áp dụng biểu 5 bậc từ 01/01/2026', url: GDT_PIT_2026 },
    ],
    verified: true,
    note: 'The law takes effect on 1 July 2026, but its rules on residents’ employment income apply from the 2026 tax period (Article 29(2)), so from January 2026.',
  },
]

/** Non-resident PIT on Vietnam-sourced employment income: a flat rate on gross pay, without deductions. */
export const PIT_NON_RESIDENT_RATE: PolicyEntry<number>[] = [
  {
    effective_from: '2009-01-01',
    effective_to: '2026-06-30',
    value: 2000,
    sources: [{ document: 'Luật Thuế TNCN 04/2007/QH12, Điều 25', url: search('04/2007/QH12') }],
    verified: false,
    note: 'Article number from the 2007 law as amended; the rate (20%) is unchanged by Law 109/2025 Article 21.',
  },
  {
    effective_from: '2026-07-01',
    value: 2000,
    sources: [{ document: 'Luật Thuế TNCN 109/2025/QH15, Điều 21', url: VBPL_PIT_2025 }],
    verified: true,
  },
]

/** Family deductions for residents, per month. */
export const FAMILY_DEDUCTION: PolicyEntry<{ self: number; dependent: number }>[] = [
  {
    effective_from: '2020-07-01',
    effective_to: '2025-12-31',
    value: { self: 11_000_000, dependent: 4_400_000 },
    sources: [
      { document: 'Nghị quyết 954/2020/UBTVQH14, Điều 1', url: search('954/2020/UBTVQH14') },
      { document: 'Tổng cục Thuế: mức giảm trừ kỳ quyết toán 2025', url: GDT_PIT_2026 },
    ],
    verified: true,
  },
  {
    effective_from: '2026-01-01',
    value: { self: 15_500_000, dependent: 6_200_000 },
    sources: [
      {
        document: 'Nghị quyết 110/2025/UBTVQH15, Điều 1–2',
        url: 'https://congbaocdn.chinhphu.vn/CongBaoCP/VanBan/2025/10/46556/59690-1-20251589-1590110-2023-ubtvqh15.pdf',
      },
      { document: 'Luật Thuế TNCN 109/2025/QH15, Điều 10', url: VBPL_PIT_2025 },
    ],
    verified: true,
  },
]

const VN_RATES: InsuranceRates = {
  employee: { bhxh: 800, bhyt: 150, bhtn: 100 },
  employer: { sickness_maternity: 300, accident: 50, retirement: 1400, bhyt: 300, bhtn: 100 },
}
const FOREIGN_RATES: InsuranceRates = {
  employee: { bhxh: 800, bhyt: 150, bhtn: 0 },
  employer: { sickness_maternity: 300, accident: 50, retirement: 1400, bhyt: 300, bhtn: 0 },
}

/** Compulsory contributions of Vietnamese employees. */
export const INSURANCE_VN: PolicyEntry<InsuranceRates>[] = [
  {
    effective_from: '2022-07-01',
    effective_to: '2025-06-30',
    value: VN_RATES,
    sources: [
      { document: 'Luật BHXH 58/2014/QH13, Điều 85–86', url: search('58/2014/QH13') },
      { document: 'Nghị định 58/2020/NĐ-CP, Điều 4 (quỹ TNLĐ-BNN 0,5%)', url: search('58/2020/NĐ-CP') },
      { document: 'Nghị định 146/2018/NĐ-CP, Điều 7 (BHYT 4,5%)', url: search('146/2018/NĐ-CP') },
      { document: 'Luật Việc làm 38/2013/QH13, Điều 57 (BHTN 1%)', url: search('38/2013/QH13') },
    ],
    verified: false,
    note: 'Rates of the earlier laws, not re-read from their official text here. The table starts in July 2022, after the temporary 0% occupational-accident rate of Resolution 68/NQ-CP ended.',
  },
  {
    effective_from: '2025-07-01',
    effective_to: '2025-12-31',
    value: VN_RATES,
    sources: [
      { document: 'Luật BHXH 41/2024/QH15, Điều 33–34', url: VBPL_SI_2024 },
      { document: 'Nghị định 158/2025/NĐ-CP (quỹ TNLĐ-BNN 0,5%)', url: 'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-158-2025-nd-cp-45240.htm' },
      { document: 'Nghị định 188/2025/NĐ-CP, Điều 6 (BHYT 4,5%: NSDLĐ 2/3, NLĐ 1/3)', url: 'https://vbpl.vn/van-ban/chi-tiet/nghi-dinh-so-188-2025-nd-cp-huong-dan-luat-bao-hiem-y-te--179711' },
      { document: 'Luật Việc làm 38/2013/QH13, Điều 57 (BHTN 1%)', url: search('38/2013/QH13') },
    ],
    verified: true,
  },
  {
    effective_from: '2026-01-01',
    value: VN_RATES,
    sources: [
      { document: 'Luật BHXH 41/2024/QH15, Điều 33–34', url: VBPL_SI_2024 },
      { document: 'Nghị định 158/2025/NĐ-CP (quỹ TNLĐ-BNN 0,5%)', url: 'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-158-2025-nd-cp-45240.htm' },
      { document: 'Nghị định 188/2025/NĐ-CP, Điều 6 (BHYT 4,5%: NSDLĐ 2/3, NLĐ 1/3)', url: 'https://vbpl.vn/van-ban/chi-tiet/nghi-dinh-so-188-2025-nd-cp-huong-dan-luat-bao-hiem-y-te--179711' },
      { document: 'Luật Việc làm 74/2025/QH15, Điều 33', url: VBPL_EMPLOYMENT_2025 },
      { document: 'Nghị định 374/2025/NĐ-CP, Điều 4 (BHTN: NLĐ 1%, NSDLĐ 1%)', url: 'https://vbpl.vn/van-ban/chi-tiet/nghi-dinh-so-374-2025-nd-cp-quy-dinh-chi-tiet-mot-so-dieu-cua-luat-viec-lam-ve-bao-hiem-that-nghiep--186281' },
    ],
    verified: true,
  },
]

/**
 * Foreign employees with a work permit (or exemption) on a labour contract of
 * 12 months or more join social and health insurance like Vietnamese staff,
 * except intra-company transferees, people at retirement age when signing,
 * and treaty cases. Unemployment insurance covers Vietnamese citizens only.
 */
export const INSURANCE_FOREIGN: PolicyEntry<InsuranceRates>[] = [
  {
    effective_from: '2022-07-01',
    effective_to: '2025-06-30',
    value: FOREIGN_RATES,
    sources: [
      { document: 'Nghị định 143/2018/NĐ-CP, Điều 12–13 (hưu trí 8% + 14% từ 01/01/2022)', url: search('143/2018/NĐ-CP') },
      { document: 'Nghị định 146/2018/NĐ-CP, Điều 7 (BHYT 4,5%)', url: search('146/2018/NĐ-CP') },
      { document: 'Luật Việc làm 38/2013/QH13, Điều 43 (BHTN chỉ áp dụng công dân Việt Nam)', url: search('38/2013/QH13') },
    ],
    verified: false,
    note: 'Decree 143/2018 brought foreigners into social insurance from 1 December 2018 and the retirement fund from 1 January 2022; not re-read from the official text here.',
  },
  {
    effective_from: '2025-07-01',
    value: FOREIGN_RATES,
    sources: [
      { document: 'Luật BHXH 41/2024/QH15, Điều 2 khoản 2, Điều 33–34', url: VBPL_SI_2024 },
      { document: 'Nghị định 158/2025/NĐ-CP, Điều 3', url: 'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-158-2025-nd-cp-45240.htm' },
      { document: 'Nghị định 188/2025/NĐ-CP, Điều 6 (BHYT 4,5%)', url: 'https://vbpl.vn/van-ban/chi-tiet/nghi-dinh-so-188-2025-nd-cp-huong-dan-luat-bao-hiem-y-te--179711' },
      { document: 'Luật Việc làm 74/2025/QH15, Điều 2 khoản 1 và Điều 31 (người lao động là công dân Việt Nam)', url: VBPL_EMPLOYMENT_2025 },
    ],
    verified: true,
  },
]

/** Trade-union fee paid by the employer on the social-insurance salary fund; employees pay nothing here. */
export const UNION_FEE: PolicyEntry<number>[] = [
  {
    effective_from: '2022-07-01',
    effective_to: '2025-06-30',
    value: 200,
    sources: [
      { document: 'Luật Công đoàn 12/2012/QH13, Điều 26', url: search('12/2012/QH13') },
      { document: 'Nghị định 191/2013/NĐ-CP, Điều 5', url: search('191/2013/NĐ-CP') },
    ],
    verified: false,
    note: 'Earlier law; not re-read from its official text here.',
  },
  {
    effective_from: '2025-07-01',
    value: 200,
    sources: [
      { document: 'Luật Công đoàn 50/2024/QH15, Điều 29 khoản 1 điểm b (sửa đổi bởi Luật 97/2025/QH15)', url: 'https://vbpl.vn/van-ban/chi-tiet/luat-cong-doan-so-50-2024-qh15--172553' },
      { document: 'Nghị định 105/2026/NĐ-CP (hiệu lực 16/05/2026)', url: search('105/2026/NĐ-CP') },
    ],
    verified: true,
  },
]

/**
 * Base salary (lương cơ sở). Until it is abolished, the "reference level"
 * of Law 41/2024 equals it (Article 141(13)): the social and health
 * insurance cap is 20 times it, and its floor is the reference level.
 */
export const BASE_SALARY: PolicyEntry<number>[] = [
  {
    effective_from: '2019-07-01',
    effective_to: '2023-06-30',
    value: 1_490_000,
    sources: [{ document: 'Nghị định 38/2019/NĐ-CP, Điều 3', url: search('38/2019/NĐ-CP') }],
    verified: false,
    note: 'Not re-read from the official text here.',
  },
  {
    effective_from: '2023-07-01',
    effective_to: '2024-06-30',
    value: 1_800_000,
    sources: [{ document: 'Nghị định 24/2023/NĐ-CP, Điều 3', url: search('24/2023/NĐ-CP') }],
    verified: false,
    note: 'Decree 73/2024 confirms it replaced Decree 24/2023; the amount was not re-read from the official text here.',
  },
  {
    effective_from: '2024-07-01',
    effective_to: '2026-06-30',
    value: 2_340_000,
    sources: [{ document: 'Nghị định 73/2024/NĐ-CP, Điều 3 khoản 2', url: 'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-73-2024-nd-cp-42169/50685.htm' }],
    verified: true,
  },
  {
    effective_from: '2026-07-01',
    value: 2_530_000,
    sources: [{ document: 'Nghị định 161/2026/NĐ-CP, Điều 3 khoản 2', url: 'https://congbaocdn.chinhphu.vn/180507251028987904/2026/5/29/469550-1779784276_v1_1780017044_signed.pdf' }],
    verified: true,
  },
]

/** Social and health insurance cap: this many times the base salary (reference level). */
export const SI_CAP_MULTIPLE: PolicyEntry<number>[] = [
  {
    effective_from: '2022-07-01',
    effective_to: '2025-06-30',
    value: 20,
    sources: [{ document: 'Luật BHXH 58/2014/QH13, Điều 89 khoản 3', url: search('58/2014/QH13') }],
    verified: false,
    note: 'Earlier law; not re-read from its official text here.',
  },
  {
    effective_from: '2025-07-01',
    value: 20,
    sources: [
      { document: 'Luật BHXH 41/2024/QH15, Điều 31 khoản 1 điểm đ', url: VBPL_SI_2024 },
      { document: 'Luật BHXH 41/2024/QH15, Điều 141 khoản 13 (mức tham chiếu bằng lương cơ sở)', url: VBPL_SI_2024 },
    ],
    verified: true,
  },
]

/** Unemployment insurance cap: this many times the regional minimum wage. */
export const UI_CAP_MULTIPLE: PolicyEntry<number>[] = [
  {
    effective_from: '2022-07-01',
    effective_to: '2025-12-31',
    value: 20,
    sources: [{ document: 'Luật Việc làm 38/2013/QH13, Điều 58 khoản 2', url: search('38/2013/QH13') }],
    verified: false,
    note: 'Earlier law; not re-read from its official text here.',
  },
  {
    effective_from: '2026-01-01',
    value: 20,
    sources: [{ document: 'Luật Việc làm 74/2025/QH15, Điều 34 khoản 2', url: VBPL_EMPLOYMENT_2025 }],
    verified: true,
  },
]

/** Regional minimum monthly wages, regions I to IV. */
export const REGIONAL_MINIMUM_WAGE: PolicyEntry<Record<Region, number>>[] = [
  {
    effective_from: '2022-07-01',
    effective_to: '2024-06-30',
    value: { 1: 4_680_000, 2: 4_160_000, 3: 3_640_000, 4: 3_250_000 },
    sources: [{ document: 'Nghị định 38/2022/NĐ-CP, Điều 3', url: search('38/2022/NĐ-CP') }],
    verified: false,
    note: 'Not re-read from the official text here.',
  },
  {
    effective_from: '2024-07-01',
    effective_to: '2025-12-31',
    value: { 1: 4_960_000, 2: 4_410_000, 3: 3_860_000, 4: 3_450_000 },
    sources: [{ document: 'Nghị định 74/2024/NĐ-CP, Điều 3', url: 'https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-74-2024-nd-cp-42170.htm' }],
    verified: true,
  },
  {
    effective_from: '2026-01-01',
    effective_to: '2026-12-31',
    value: { 1: 5_310_000, 2: 4_730_000, 3: 4_140_000, 4: 3_700_000 },
    sources: [
      {
        document: 'Nghị định 293/2025/NĐ-CP, Điều 3',
        url: 'https://congbaocdn.chinhphu.vn/CongBaoCP/VanBan/2025/11/46568/59713-1-20251591-1592293-2025-nd-cp.pdf',
      },
    ],
    verified: true,
  },
  {
    effective_from: '2027-01-01',
    value: { 1: 5_700_000, 2: 5_080_000, 3: 4_450_000, 4: 4_040_000 },
    sources: [{ document: 'Nghị định 399/2026/NĐ-CP, Điều 3', url: 'https://datafiles.chinhphu.vn/cpp/files/vbpq/2026/11/399_2026_nd-cp_02112026_6-signed.signed.pdf' }],
    verified: true,
  },
]

export class PolicyGap extends Error {}

/** The entry of `table` in force on `date` (YYYY-MM-DD); a date the table does not cover is a PolicyGap. */
export function inForce<T>(table: PolicyEntry<T>[], date: string, name: string): PolicyEntry<T> {
  const entry = table.find((item) => item.effective_from <= date && (!item.effective_to || date <= item.effective_to))
  if (!entry) throw new PolicyGap(`no ${name} is on record for ${date}; the table covers ${table[0]?.effective_from ?? 'nothing'} onward`)
  return entry
}
