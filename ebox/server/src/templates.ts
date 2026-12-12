import type { BoxDefinition } from './box.ts'

/**
 * Spaces a team starts from: a business domain with how its work is done
 * (the goal, which the agent keeps in mind in every task) and the Box that
 * tracks it. Each is written in Vietnamese and English; the team edits both
 * afterwards like any Space.
 */

export type Lang = 'vi' | 'en'
type Text = Record<Lang, string>
type Template = {
  id: string
  name: Text
  summary: Text
  goal: Text
  box: (lang: Lang) => BoxDefinition
}

const pick = (lang: Lang, vi: string, en: string) => (lang === 'vi' ? vi : en)

const views = (lang: Lang, extra: BoxDefinition['views'] = []): BoxDefinition['views'] => [
  { id: 'overview', title: pick(lang, 'Tổng quan', 'Overview'), type: 'overview' },
  { id: 'mine', title: pick(lang, 'Việc của tôi', 'My tasks'), type: 'list', mine: 'assigned' },
  ...extra,
  { id: 'calendar', title: pick(lang, 'Lịch', 'Calendar'), type: 'calendar' },
  { id: 'board', title: pick(lang, 'Bảng', 'Board'), type: 'board' },
  { id: 'files', title: pick(lang, 'Tệp mới', 'Files'), type: 'files' },
]

export const SPACE_TEMPLATES: Template[] = [
  {
    id: 'admin',
    name: { vi: 'Hành chính', en: 'Administration' },
    summary: {
      vi: 'Giấy xác nhận, văn phòng phẩm, sửa chữa, đặt xe và các yêu cầu hằng ngày của nhân viên.',
      en: 'Certificates, supplies, repairs, cars, and the everyday requests employees make.',
    },
    goal: {
      vi: `Xử lý yêu cầu hành chính của nhân viên nhanh và đúng quy định.
- Mỗi yêu cầu là một công việc: ghi rõ ai cần, cần gì, hạn khi nào.
- Trả lời dựa trên quy định trong thư mục (hr/, quy-dinh/, knowledge/) và trích dẫn tệp. Không có quy định thì nói rõ và hỏi người phụ trách, không đoán.
- Giấy tờ cần ký hoặc đóng dấu: soạn bản nháp theo mẫu trong thư mục, chuyển người duyệt.
- Xong việc thì đề xuất ghi lại cách làm vào knowledge/ để lần sau làm nhanh hơn.`,
      en: `Handle employees' administrative requests quickly and by the rules.
- Each request is a task: who needs what, and by when.
- Answer from the rules in the folder (hr/, policies/, knowledge/) and cite the file. When no rule covers it, say so and ask the owner; never guess.
- Papers that need signing or a stamp: draft them from the templates in the folder and send them for approval.
- When a task is done, propose a knowledge/ note so the next one goes faster.`,
    },
    box: (lang) => ({
      title: pick(lang, 'Yêu cầu hành chính', 'Admin requests'),
      privacy: 'space',
      stages: [
        { id: 'new', label: pick(lang, 'Mới', 'New') },
        { id: 'doing', label: pick(lang, 'Đang xử lý', 'In progress') },
        { id: 'approval', label: pick(lang, 'Chờ duyệt', 'Awaiting approval') },
        { id: 'done', label: pick(lang, 'Xong', 'Done'), final: true },
        { id: 'cancelled', label: pick(lang, 'Hủy', 'Cancelled'), final: true },
      ],
      fields: [{ id: 'kind', label: pick(lang, 'Loại yêu cầu', 'Request type'), type: 'text' }],
      roles: [],
      actions: [
        { id: 'take', label: pick(lang, 'Nhận xử lý', 'Start'), from: ['new'], to: 'doing', by: ['assignee', 'manager'] },
        { id: 'ask', label: pick(lang, 'Gửi duyệt', 'Send for approval'), from: ['doing'], to: 'approval', by: ['assignee', 'manager'] },
        { id: 'approve', label: pick(lang, 'Duyệt', 'Approve'), from: ['approval'], to: 'doing', by: ['manager'] },
        { id: 'finish', label: pick(lang, 'Hoàn thành', 'Mark done'), from: ['doing'], to: 'done', by: ['assignee', 'manager'] },
        { id: 'cancel', label: pick(lang, 'Hủy', 'Cancel'), from: ['new', 'doing', 'approval'], to: 'cancelled', by: ['requester', 'manager'], note: true },
      ],
      views: views(lang, [{ id: 'due', title: pick(lang, 'Sắp đến hạn', 'Due soon'), type: 'due', days: 7 }]),
      remind_days: [1, 0],
    }),
  },
  {
    id: 'recruiting',
    name: { vi: 'Tuyển dụng', en: 'Recruiting' },
    summary: {
      vi: 'Theo dõi ứng viên từ lúc nộp hồ sơ đến ngày nhận việc.',
      en: 'Follow candidates from application to their first day.',
    },
    goal: {
      vi: `Tuyển đủ người đúng hạn cho các vị trí đang mở.
- Mỗi ứng viên là một công việc; ghi vị trí và ngày dự kiến nhận việc.
- Đọc CV trong thư mục, tóm tắt kinh nghiệm so với yêu cầu vị trí, chỉ ra điểm còn thiếu. Không tự loại ứng viên: đề xuất và để người phụ trách quyết định.
- Soạn thư mời phỏng vấn, thư mời nhận việc theo mẫu trong thư mục.
- Không đưa thông tin cá nhân của ứng viên ra ngoài Space này.`,
      en: `Hire the people the open positions need, on time.
- Each candidate is a task, with the position and the expected start date.
- Read CVs in the folder, summarize experience against the position, and say what is missing. Never reject a candidate yourself: propose, and the owner decides.
- Draft interview invitations and offers from the templates in the folder.
- Keep candidates' personal data inside this Space.`,
    },
    box: (lang) => ({
      title: pick(lang, 'Ứng viên', 'Candidates'),
      privacy: 'space',
      stages: [
        { id: 'applied', label: pick(lang, 'Đã nộp', 'Applied') },
        { id: 'interview', label: pick(lang, 'Phỏng vấn', 'Interview') },
        { id: 'offer', label: pick(lang, 'Mời nhận việc', 'Offer') },
        { id: 'hired', label: pick(lang, 'Đã nhận việc', 'Hired'), final: true },
        { id: 'rejected', label: pick(lang, 'Không phù hợp', 'Not a fit'), final: true },
      ],
      fields: [
        { id: 'position', label: pick(lang, 'Vị trí', 'Position'), type: 'text' },
        { id: 'start', label: pick(lang, 'Ngày nhận việc', 'Start date'), type: 'date' },
      ],
      roles: [],
      actions: [
        { id: 'interview', label: pick(lang, 'Mời phỏng vấn', 'Invite to interview'), from: ['applied'], to: 'interview', by: ['assignee', 'manager'] },
        { id: 'offer', label: pick(lang, 'Gửi lời mời', 'Make an offer'), from: ['interview'], to: 'offer', by: ['manager'] },
        { id: 'hire', label: pick(lang, 'Đã nhận việc', 'Hired'), from: ['offer'], to: 'hired', by: ['assignee', 'manager'] },
        { id: 'reject', label: pick(lang, 'Không phù hợp', 'Not a fit'), from: ['applied', 'interview', 'offer'], to: 'rejected', by: ['manager'], note: true },
      ],
      views: views(lang, [{ id: 'by_position', title: pick(lang, 'Theo người phụ trách', 'By recruiter'), type: 'stats', by: 'assignee' }]),
      remind_days: [2, 0],
    }),
  },
  {
    id: 'expenses',
    name: { vi: 'Duyệt chi phí', en: 'Expense approval' },
    summary: {
      vi: 'Đề nghị chi, duyệt theo hạn mức, kế toán thanh toán.',
      en: 'Spending requests, approved by limit, paid by accounting.',
    },
    goal: {
      vi: `Duyệt và thanh toán chi phí đúng hạn mức, có chứng từ.
- Mỗi đề nghị là một công việc với số tiền (VND) và lý do.
- Kiểm tra chứng từ đính kèm (hóa đơn, báo giá) và so với quy định chi tiêu trong thư mục; chỉ ra chỗ thiếu.
- Quản lý duyệt khoản đến 5.000.000 đ; khoản lớn hơn cần Giám đốc duyệt. Kế toán ghi số chứng từ khi đã chi.
- Không bao giờ nói một khoản đã được duyệt hay đã chi khi chưa có người làm việc đó trong Box.`,
      en: `Approve and pay expenses within limits, with receipts.
- Each request is a task with an amount (VND) and a reason.
- Check the attached receipts or quotes against the spending rules in the folder and say what is missing.
- Managers approve up to 5,000,000 VND; larger amounts need the director. Accounting notes the voucher number when it pays.
- Never say an expense is approved or paid until a person did it in the Box.`,
    },
    box: (lang) => ({
      title: pick(lang, 'Duyệt chi phí', 'Expenses'),
      privacy: 'own',
      stages: [
        { id: 'submitted', label: pick(lang, 'Đã gửi', 'Submitted') },
        { id: 'approved', label: pick(lang, 'Đã duyệt', 'Approved') },
        { id: 'paid', label: pick(lang, 'Đã chi', 'Paid'), final: true },
        { id: 'rejected', label: pick(lang, 'Từ chối', 'Rejected'), final: true },
      ],
      fields: [{ id: 'amount', label: pick(lang, 'Số tiền (VND)', 'Amount (VND)'), type: 'number' }],
      roles: [
        { id: 'director', label: pick(lang, 'Giám đốc', 'Director') },
        { id: 'accounting', label: pick(lang, 'Kế toán', 'Accounting') },
      ],
      actions: [
        { id: 'approve', label: pick(lang, 'Duyệt', 'Approve'), from: ['submitted'], to: 'approved', by: ['manager'], if: { field: 'amount', op: 'lte', value: 5_000_000 } },
        { id: 'approve_large', label: pick(lang, 'Giám đốc duyệt', 'Director approves'), from: ['submitted'], to: 'approved', by: ['role:director'], if: { field: 'amount', op: 'gt', value: 5_000_000 } },
        { id: 'pay', label: pick(lang, 'Đã chi', 'Mark paid'), from: ['approved'], to: 'paid', by: ['role:accounting'], note: true },
        { id: 'reject', label: pick(lang, 'Từ chối', 'Reject'), from: ['submitted', 'approved'], to: 'rejected', by: ['manager', 'role:director'], note: true },
      ],
      views: views(lang, [
        { id: 'waiting', title: pick(lang, 'Chờ duyệt / chờ chi', 'To approve or pay'), type: 'list', stages: ['submitted', 'approved'] },
        { id: 'by_month', title: pick(lang, 'Tổng tiền theo tháng', 'Amount by month'), type: 'stats', field: 'amount', by: 'month' },
      ]),
      remind_days: [2, 0],
    }),
  },
  {
    id: 'contracts',
    name: { vi: 'Hợp đồng & giấy phép', en: 'Contracts & permits' },
    summary: {
      vi: 'Theo dõi hạn hợp đồng, giấy phép, bảo hiểm để gia hạn kịp lúc.',
      en: 'Track when contracts, permits, and insurance expire, and renew in time.',
    },
    goal: {
      vi: `Không để hợp đồng, giấy phép hay bảo hiểm nào hết hạn mà không ai biết.
- Mỗi tệp hợp đồng tải lên: đọc bên ký, giá trị, ngày hết hạn và thời hạn báo trước; tạo công việc nháp với hạn là ngày phải báo trước.
- Khi có phiên bản mới, nói rõ điều gì thay đổi (giá, thời hạn, điều khoản) và trích dẫn cả hai phiên bản.
- Gia hạn hay chấm dứt do người phụ trách quyết định; bạn chỉ chuẩn bị thông tin và bản nháp.`,
      en: `Never let a contract, permit, or insurance policy expire unnoticed.
- For each contract uploaded: read the parties, value, expiry, and notice period, and draft a task due on the notice date.
- When a new version arrives, say what changed (price, term, clauses) and cite both versions.
- Renewing or ending is the owner's decision; you prepare the facts and the drafts.`,
    },
    box: (lang) => ({
      title: pick(lang, 'Hạn hợp đồng', 'Renewals'),
      privacy: 'space',
      stages: [
        { id: 'active', label: pick(lang, 'Còn hiệu lực', 'Active') },
        { id: 'renewing', label: pick(lang, 'Đang gia hạn', 'Renewing') },
        { id: 'renewed', label: pick(lang, 'Đã gia hạn', 'Renewed'), final: true },
        { id: 'ended', label: pick(lang, 'Kết thúc', 'Ended'), final: true },
      ],
      fields: [
        { id: 'party', label: pick(lang, 'Đối tác', 'Counterparty'), type: 'text' },
        { id: 'value', label: pick(lang, 'Giá trị (VND)', 'Value (VND)'), type: 'number' },
      ],
      roles: [],
      actions: [
        { id: 'renew', label: pick(lang, 'Bắt đầu gia hạn', 'Start renewal'), from: ['active'], to: 'renewing', by: ['assignee', 'manager'] },
        { id: 'renewed', label: pick(lang, 'Đã gia hạn', 'Renewed'), from: ['renewing'], to: 'renewed', by: ['manager'], note: true },
        { id: 'end', label: pick(lang, 'Kết thúc', 'End'), from: ['active', 'renewing'], to: 'ended', by: ['manager'], note: true },
      ],
      views: views(lang, [{ id: 'due', title: pick(lang, 'Sắp hết hạn', 'Expiring soon'), type: 'due', days: 60 }]),
      remind_days: [30, 7, 0],
      draft_from_files: true,
    }),
  },
]

/** What the picker shows: names, summaries, and the goal it fills in, in one language. */
export function templateList(lang: Lang) {
  return SPACE_TEMPLATES.map((template) => {
    const box = template.box(lang)
    return {
      id: template.id,
      name: template.name[lang],
      summary: template.summary[lang],
      goal: template.goal[lang],
      /** The way a task goes, ending in one of the final stages: "New → Doing → Done / Cancelled". */
      flow: `${box.stages.filter((stage) => !stage.final).map((stage) => stage.label).join(' → ')} → ${box.stages.filter((stage) => stage.final).map((stage) => stage.label).join(' / ')}`,
    }
  })
}

export function findTemplate(id: unknown): Template | undefined {
  return SPACE_TEMPLATES.find((template) => template.id === id)
}
