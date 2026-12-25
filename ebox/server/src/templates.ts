import type { BoxDefinition, Dashboard, FieldType, Principal } from './box.ts'
import type { Language } from './prefs.ts'
import { OFFICE_SPECS } from './templates-office.ts'

/**
 * Spaces a team starts from: a business domain with how its work is done
 * (the goal, which the agent keeps in mind in every task) and the Box that
 * tracks it. Every label is written in Vietnamese, English, and Chinese: the
 * Box is stored in its creator's language and carries the other two as
 * translations, so every reader sees the same agreed words instead of a
 * machine translation. The team edits all of it afterwards like any Space.
 */

export type Lang = 'vi' | 'en' | 'zh'
export const TEMPLATE_LANGS: Lang[] = ['vi', 'en', 'zh']
type T3 = Record<Lang, string>
const t = (vi: string, en: string, zh: string): T3 => ({ vi, en, zh })

type FieldSpec = { id: string; label: T3; type: FieldType; options?: T3[] }
type Spec = {
  title: T3
  privacy: 'space' | 'own'
  stages: { id: string; label: T3; final?: true; sla_days?: number }[]
  fields: FieldSpec[]
  roles: { id: string; label: T3 }[]
  actions: {
    id: string
    label: T3
    from: string[]
    to: string
    by: Principal[]
    note?: true
    if?: { field: string; op: 'gt' | 'gte' | 'lt' | 'lte'; value: number } | { field: string; op: 'in' | 'not_in'; values: T3[] }
    requires?: string[]
    then?: { template: string }
    handover?: string
    not_own?: string
  }[]
  /**
   * The desk's leading picture, the question it asks while empty, and something people say there. The example
   * is written in every language: a model copies its amounts, such as 1500 万, instead of rewriting them.
   */
  dashboard: { type: Dashboard['type']; field?: string; question: T3; example: Record<Language, string> }
  remind_days: number[]
  draft_from_files?: true
  self_approve?: true
  dedupe?: string[]
  due_from?: { field: string; days: number }
  records?: { label: T3; fields: FieldSpec[]; title: string; key: string[]; track?: { field: string; days: number }[]; private?: string[]; number?: { field: string; prefix: string } }
}
export type TemplateSpec = { id: string; icon: string; name: T3; summary: T3; goal: T3; spec: Spec }
export type Template = TemplateSpec & { box: (lang: Lang) => BoxDefinition }

/** A template's Box in one language, with the other languages' labels as its translations. */
function compile(id: string, spec: Spec, lang: Lang): BoxDefinition {
  const others = TEMPLATE_LANGS.filter((other) => other !== lang)
  const tables = Object.fromEntries(others.map((other) => [other, {} as Record<string, string>])) as Record<Lang, Record<string, string>>
  const say = (text: T3) => {
    for (const other of others) tables[other][text[lang]] = text[other]
    return text[lang]
  }
  const field = (item: FieldSpec) => ({ id: item.id, label: say(item.label), type: item.type, ...(item.options ? { options: item.options.map(say) } : {}) })
  const definition: BoxDefinition = {
    title: say(spec.title),
    template: id,
    privacy: spec.privacy,
    stages: spec.stages.map((stage) => ({ ...stage, label: say(stage.label) })),
    fields: spec.fields.map(field),
    roles: spec.roles.map((role) => ({ id: role.id, label: say(role.label) })),
    actions: spec.actions.map((action) => {
      const { label, if: condition, ...rest } = action
      return {
        ...rest,
        label: say(label),
        ...(condition ? { if: 'values' in condition ? { field: condition.field, op: condition.op, values: condition.values.map(say) } : condition } : {}),
      }
    }),
    dashboard: { ...spec.dashboard, question: say(spec.dashboard.question), example: say(spec.dashboard.example) },
    remind_days: [...spec.remind_days].sort((a, b) => b - a),
    ...(spec.draft_from_files ? { draft_from_files: true } : {}),
    ...(spec.self_approve ? { self_approve: true } : {}),
    ...(spec.dedupe ? { dedupe: spec.dedupe } : {}),
    ...(spec.due_from ? { due_from: spec.due_from } : {}),
  }
  if (spec.records) {
    const { label, fields, track, private: hidden, ...rest } = spec.records
    definition.records = { ...rest, label: say(label), fields: fields.map(field), ...(track ? { track } : {}), ...(hidden ? { private: hidden } : {}) }
  }
  definition.translations = Object.fromEntries(others.map((other) => [other, tables[other]]))
  return definition
}

const cancel = t('Hủy', 'Cancel', '取消')

const SPECS: TemplateSpec[] = [
  {
    id: 'admin',
    icon: 'admin',
    name: t('Hành chính', 'Administration', '行政服务'),
    summary: t(
      'Giấy xác nhận, sửa chữa, văn phòng phẩm, đặt xe: mỗi yêu cầu một mã số, có người phụ trách và thời hạn.',
      'Certificates, repairs, supplies, cars: every request gets a number, an owner, and a time limit.',
      '证明、报修、用品、用车：每个请求有编号、责任人和时限。'
    ),
    goal: {
      vi: `Xử lý yêu cầu hành chính của nhân viên nhanh và đúng quy định.
- Mỗi yêu cầu là một công việc: ai cần, loại yêu cầu, cần gì, hạn khi nào. Thiếu thông tin thì hỏi lại bằng ask_user.
- Trả lời dựa trên quy định trong thư mục và trích dẫn tệp. Không có quy định thì nói rõ và hỏi người phụ trách, không đoán.
- Hoàn thành phải có bằng chứng (ảnh sửa xong, giấy đã ký): nhắc người phụ trách đính kèm vào trường Bằng chứng.
- Người yêu cầu xác nhận mới là xong. Xong việc thì đề xuất ghi cách làm vào knowledge/.`,
      en: `Handle employees' administrative requests quickly and by the rules.
- Each request is a task: who needs it, the request type, what, and by when. Ask with ask_user when something is missing.
- Answer from the rules in the folder and cite the file. When no rule covers it, say so and ask the owner; never guess.
- Finishing needs proof (a photo of the repair, the signed paper): remind the assignee to attach it in the Proof field.
- It is done only when the requester confirms. Then propose a knowledge/ note on how it was handled.`,
      zh: `按制度快速办好员工的行政请求。
- 每个请求是一个任务：谁需要、请求类型、要什么、何时要。缺信息就用 ask_user 问清楚。
- 依据文件夹里的制度回答并注明出处。没有制度覆盖时直说，并请负责人决定，不要猜。
- 办结要有凭证（修好的照片、签好的文件）：提醒负责人把它放进“凭证”字段。
- 申请人确认才算完成。完成后建议在 knowledge/ 里记下这次的办法。`,
    },
    spec: {
      title: t('Yêu cầu hành chính', 'Admin requests', '行政请求'),
      privacy: 'space',
      stages: [
        { id: 'new', label: t('Mới', 'New', '新建'), sla_days: 1 },
        { id: 'doing', label: t('Đang xử lý', 'In progress', '处理中'), sla_days: 3 },
        { id: 'confirm', label: t('Chờ xác nhận', 'To confirm', '待确认'), sla_days: 2 },
        { id: 'done', label: t('Xong', 'Done', '已完成'), final: true },
        { id: 'cancelled', label: t('Đã hủy', 'Cancelled', '已取消'), final: true },
      ],
      fields: [
        {
          id: 'kind',
          label: t('Loại yêu cầu', 'Request type', '请求类型'),
          type: 'select',
          options: [t('Giấy xác nhận', 'Certificate', '证明'), t('Sửa chữa', 'Repair', '报修'), t('Văn phòng phẩm', 'Supplies', '用品'), t('Đặt xe', 'Car', '用车'), t('Khác', 'Other', '其他')],
        },
        { id: 'proof', label: t('Bằng chứng', 'Proof', '完成凭证'), type: 'file' },
      ],
      roles: [],
      actions: [
        { id: 'take', label: t('Nhận xử lý', 'Start', '开始处理'), from: ['new'], to: 'doing', by: ['assignee', 'manager'], requires: ['kind'] },
        { id: 'finish', label: t('Báo xong', 'Report done', '提交完成'), from: ['doing'], to: 'confirm', by: ['assignee', 'manager'], requires: ['proof'] },
        { id: 'accept', label: t('Xác nhận xong', 'Confirm done', '确认完成'), from: ['confirm'], to: 'done', by: ['requester', 'manager'] },
        { id: 'redo', label: t('Chưa xong', 'Not done yet', '未完成'), from: ['confirm'], to: 'doing', by: ['requester', 'manager'], note: true },
        { id: 'cancel', label: cancel, from: ['new', 'doing'], to: 'cancelled', by: ['requester', 'manager'], note: true },
      ],
      dashboard: { type: 'progress', question: t('Bạn cần hành chính giúp gì?', 'What do you need from the office?', '需要行政帮什么忙？'), example: { ...t('Máy lạnh phòng họp bị hỏng', 'The meeting room air conditioner is broken', '会议室空调坏了'), fr: 'La climatisation de la salle de réunion est en panne', ja: '会議室のエアコンが故障しました', ru: 'В переговорной сломался кондиционер' } },
      remind_days: [1, 0],
      dedupe: ['requester', 'kind'],
    },
  },
  {
    id: 'purchasing',
    icon: 'purchasing',
    name: t('Mua hàng & chi phí', 'Purchasing & expenses', '采购与费用'),
    summary: t(
      'Từ đề nghị đến thanh toán: duyệt theo hạn mức, báo giá, hóa đơn và chứng từ chi nối thành một chuỗi.',
      'From request to payment: approval by limit, with the quote, invoice, and payment proof chained together.',
      '从申请到付款：按金额分级审批，报价、发票、付款凭证串成一条链。'
    ),
    goal: {
      vi: `Mua đúng, chi đúng hạn mức, đủ chứng từ.
- Mỗi đề nghị là một công việc với số tiền (VND), nhà cung cấp và lý do.
- Đọc báo giá, hóa đơn đính kèm: kiểm tra cộng dồn, thuế, tên nhà cung cấp; chỉ ra chỗ sai hoặc thiếu và đề xuất số tiền bằng suggest_task_change.
- Quản lý duyệt đến 20.000.000 đ; lớn hơn cần Giám đốc. Mua hàng đặt hàng, người yêu cầu xác nhận đã nhận, Kế toán chi khi đủ hóa đơn và chứng từ chi.
- Nhà cung cấp mới: đề xuất hồ sơ bằng propose_record từ báo giá. Không bao giờ nói đã duyệt hay đã chi khi chưa có người làm trong sổ theo dõi.`,
      en: `Buy the right things, pay within limits, with every document.
- Each request is a task with an amount (VND), a supplier, and a reason.
- Read the attached quote or invoice: check sums, tax, and the supplier's name; point out errors or gaps and suggest the amount with suggest_task_change.
- Managers approve up to 20,000,000 VND; more needs the director. Purchasing orders, the requester confirms receipt, accounting pays once the invoice and payment proof are attached.
- For a new supplier, propose its record from the quote with propose_record. Never say something is approved or paid until a person did it in the tracker.`,
      zh: `买对东西，按限额付款，单据齐全。
- 每个申请是一个任务，带金额（VND）、供应商和事由。
- 阅读附上的报价单或发票：核对合计、税额和供应商名称；指出错漏，并用 suggest_task_change 建议金额。
- 主管可批到 20,000,000 đ，超过需要总监批准。采购下单，申请人确认收货，发票和付款凭证齐全后会计付款。
- 新供应商：用 propose_record 从报价单建议它的档案。台账里没有人操作之前，绝不说已批准或已付款。`,
    },
    spec: {
      title: t('Mua hàng & chi phí', 'Purchases & expenses', '采购与费用'),
      privacy: 'space',
      stages: [
        { id: 'submitted', label: t('Chờ duyệt', 'To approve', '待审批'), sla_days: 2 },
        { id: 'approved', label: t('Đã duyệt', 'Approved', '已审批'), sla_days: 3 },
        { id: 'ordered', label: t('Đã đặt hàng', 'Ordered', '已下单'), sla_days: 10 },
        { id: 'received', label: t('Đã nhận hàng', 'Received', '已收货'), sla_days: 5 },
        { id: 'paid', label: t('Đã chi', 'Paid', '已付款'), final: true },
        { id: 'rejected', label: t('Từ chối', 'Rejected', '已驳回'), final: true },
      ],
      fields: [
        { id: 'amount', label: t('Số tiền (VND)', 'Amount (VND)', '金额 (VND)'), type: 'number' },
        { id: 'supplier', label: t('Nhà cung cấp', 'Supplier', '供应商'), type: 'text' },
        { id: 'quote', label: t('Báo giá', 'Quote', '报价单'), type: 'file' },
        { id: 'invoice', label: t('Hóa đơn', 'Invoice', '发票'), type: 'file' },
        { id: 'payment', label: t('Chứng từ chi', 'Payment proof', '付款凭证'), type: 'file' },
      ],
      roles: [
        { id: 'director', label: t('Giám đốc', 'Director', '总监') },
        { id: 'purchasing', label: t('Mua hàng', 'Purchasing', '采购') },
        { id: 'accounting', label: t('Kế toán', 'Accounting', '会计') },
      ],
      actions: [
        {
          id: 'approve',
          label: t('Duyệt', 'Approve', '批准'),
          from: ['submitted'],
          to: 'approved',
          by: ['manager'],
          if: { field: 'amount', op: 'lte', value: 20_000_000 },
          requires: ['amount', 'quote'],
        },
        {
          id: 'approve_large',
          label: t('Giám đốc duyệt', 'Director approves', '总监批准'),
          from: ['submitted'],
          to: 'approved',
          by: ['role:director'],
          if: { field: 'amount', op: 'gt', value: 20_000_000 },
          requires: ['amount', 'quote'],
        },
        { id: 'order', label: t('Đặt hàng', 'Place order', '下单'), from: ['approved'], to: 'ordered', by: ['role:purchasing', 'assignee'], requires: ['supplier'] },
        { id: 'receive', label: t('Xác nhận đã nhận', 'Confirm receipt', '确认收货'), from: ['ordered'], to: 'received', by: ['requester', 'assignee'] },
        { id: 'pay', label: t('Đã chi', 'Mark paid', '确认付款'), from: ['received'], to: 'paid', by: ['role:accounting'], note: true, requires: ['invoice', 'payment'] },
        { id: 'reject', label: t('Từ chối', 'Reject', '驳回'), from: ['submitted', 'approved'], to: 'rejected', by: ['manager', 'role:director'], note: true },
      ],
      dashboard: { type: 'money', field: 'amount', question: t('Bạn cần mua gì?', 'What do you need to buy?', '想买什么？'), example: { ...t('Mua 10 ghế văn phòng, khoảng 15 triệu', 'Buy 10 office chairs, about 15 million', '买 10 把办公椅，大约 1500 万'), fr: 'Acheter 10 chaises de bureau, environ 15 millions de dongs', ja: 'オフィスチェアを10脚購入、約1,500万ドン', ru: 'Купить 10 офисных кресел, примерно 15 млн донгов' } },
      remind_days: [2, 0],
      dedupe: ['requester', 'supplier', 'amount'],
      records: {
        label: t('Nhà cung cấp', 'Suppliers', '供应商'),
        title: 'name',
        key: ['tax_code'],
        fields: [
          { id: 'name', label: t('Tên', 'Name', '名称'), type: 'text' },
          { id: 'tax_code', label: t('Mã số thuế', 'Tax code', '税号'), type: 'text' },
          { id: 'contact', label: t('Người liên hệ', 'Contact', '联系人'), type: 'text' },
          { id: 'phone', label: t('Điện thoại', 'Phone', '电话'), type: 'text' },
          { id: 'bank', label: t('Tài khoản ngân hàng', 'Bank account', '银行账户'), type: 'text' },
          { id: 'contract_end', label: t('Hết hạn hợp đồng', 'Contract ends', '合同到期'), type: 'date' },
        ],
        track: [{ field: 'contract_end', days: 30 }],
        private: ['bank'],
      },
    },
  },
  {
    id: 'recruiting',
    icon: 'recruiting',
    name: t('Tuyển nhân viên Việt Nam', 'Hiring Vietnamese staff', '招聘越南籍员工'),
    summary: t(
      'Ứng viên từ hồ sơ đến ngày nhận việc: đánh giá có dẫn chứng, không trùng ứng viên, nhận việc chuyển sang nhập môn.',
      'Candidates from CV to first day: evidence-based reviews, no duplicate candidates, and hires handed to onboarding.',
      '候选人从简历到入职：评价有依据，候选人不重复，录用后自动交给入职。'
    ),
    goal: {
      vi: `Tuyển đủ người đúng hạn, đánh giá công bằng và có dẫn chứng.
- Mỗi ứng viên là một công việc và một hồ sơ ứng viên (số điện thoại là khóa). Trùng số điện thoại thì báo, không tạo hồ sơ thứ hai.
- Đọc CV, so với yêu cầu vị trí trong thư mục. Mỗi nhận xét phải trích câu trong CV; điều chưa kiểm chứng ghi rõ "chưa kiểm chứng".
- Khi cần chọn giữa nhiều ứng viên, dùng publish_artifact làm bảng so sánh để quản lý quyết định. Không tự loại ứng viên.
- Lương, phúc lợi, ca làm chỉ trả lời theo tài liệu đã duyệt; không có thì nói sẽ hỏi Nhân sự. Không đưa dữ liệu ứng viên ra ngoài phòng này.`,
      en: `Hire the people the positions need, on time, fairly, and on evidence.
- Each candidate is a task and a candidate record (the phone number is the key). Flag a repeated phone number instead of making a second record.
- Read the CV against the position's requirements in the folder. Quote the CV for every judgement; mark what is unverified as unverified.
- When choosing between candidates, publish a comparison with publish_artifact for the manager to decide. Never reject a candidate yourself.
- Answer pay, benefits, and shifts only from approved documents; otherwise say HR will answer. Keep candidates' data inside this desk.`,
      zh: `按时招到岗位需要的人，评价公平、有依据。
- 每位候选人是一个任务和一份候选人档案（以电话号码为准）。号码重复时提示，不建第二份档案。
- 对照文件夹里的岗位要求阅读简历。每条评价都要引用简历原文；未核实的内容标明“未核实”。
- 需要在多位候选人之间选择时，用 publish_artifact 发布对比，交主管决定。绝不自行淘汰候选人。
- 薪资、福利和班次只按已批准的文件回答；没有就说明由人事答复。候选人资料不出这个业务台。`,
    },
    spec: {
      title: t('Ứng viên', 'Candidates', '候选人'),
      privacy: 'space',
      self_approve: true,
      stages: [
        { id: 'applied', label: t('Đã nộp', 'Applied', '已投递'), sla_days: 3 },
        { id: 'interview', label: t('Phỏng vấn', 'Interview', '面试'), sla_days: 7 },
        { id: 'decision', label: t('Chờ quyết định', 'To decide', '待决定'), sla_days: 3 },
        { id: 'hired', label: t('Đã chuyển nhập môn', 'Sent to onboarding', '已交接入职'), final: true },
        { id: 'rejected', label: t('Không phù hợp', 'Not a fit', '不合适'), final: true },
      ],
      fields: [
        { id: 'position', label: t('Vị trí', 'Position', '岗位'), type: 'text' },
        { id: 'phone', label: t('Điện thoại', 'Phone', '电话'), type: 'text' },
        { id: 'cv', label: t('CV', 'CV', '简历'), type: 'file' },
        {
          id: 'score',
          label: t('Đánh giá', 'Rating', '评价'),
          type: 'select',
          options: [t('Rất phù hợp', 'Strong', '很合适'), t('Phù hợp', 'Good', '合适'), t('Cần cân nhắc', 'Maybe', '待定'), t('Không phù hợp', 'No', '不合适')],
        },
        { id: 'start', label: t('Ngày nhận việc', 'Start date', '入职日期'), type: 'date' },
      ],
      roles: [
        { id: 'hr', label: t('Nhân sự', 'HR', '人事') },
        { id: 'interviewer', label: t('Người phỏng vấn', 'Interviewer', '面试官') },
      ],
      actions: [
        { id: 'invite', label: t('Mời phỏng vấn', 'Invite to interview', '邀请面试'), from: ['applied'], to: 'interview', by: ['assignee', 'manager', 'role:hr'], requires: ['position', 'cv'] },
        { id: 'review', label: t('Gửi đánh giá', 'Submit review', '提交评价'), from: ['interview'], to: 'decision', by: ['assignee', 'manager', 'role:hr', 'role:interviewer'], requires: ['score'], note: true },
        {
          id: 'hire',
          label: t('Nhận việc', 'Hire', '录用'),
          from: ['decision'],
          to: 'hired',
          by: ['manager'],
          requires: ['start'],
          then: { template: 'onboarding' },
        },
        { id: 'reject', label: t('Không phù hợp', 'Not a fit', '不合适'), from: ['applied', 'interview', 'decision'], to: 'rejected', by: ['manager'], note: true },
      ],
      dashboard: { type: 'funnel', field: 'position', question: t('Bạn muốn tuyển ai?', 'Who do you want to hire?', '现在想招什么人？'), example: { ...t('Hẹn phỏng vấn Phạm Long vào thứ Năm', 'Set up an interview with Phạm Long on Thursday', '帮我约范龙周四面试'), fr: 'Fixer un entretien avec Phạm Long jeudi', ja: 'Phạm Long さんの面接を木曜日に設定して', ru: 'Назначить собеседование с Phạm Long на четверг' } },
      remind_days: [2, 0],
      dedupe: ['phone'],
      records: {
        label: t('Hồ sơ ứng viên', 'Candidate profiles', '候选人档案'),
        title: 'name',
        key: ['phone'],
        fields: [
          { id: 'name', label: t('Họ tên', 'Name', '姓名'), type: 'text' },
          { id: 'phone', label: t('Điện thoại', 'Phone', '电话'), type: 'text' },
          { id: 'position', label: t('Vị trí ứng tuyển', 'Applied for', '应聘岗位'), type: 'text' },
          {
            id: 'source',
            label: t('Nguồn', 'Source', '来源'),
            type: 'select',
            options: [t('Giới thiệu', 'Referral', '内推'), t('Trang tuyển dụng', 'Job site', '招聘网站'), t('Tại cổng', 'Walk-in', '现场'), t('Khác', 'Other', '其他')],
          },
          { id: 'years', label: t('Số năm kinh nghiệm', 'Years of experience', '工作年限'), type: 'number' },
          { id: 'email', label: t('Email', 'Email', '邮箱'), type: 'text' },
          { id: 'expected_pay', label: t('Lương mong muốn', 'Expected pay', '期望薪资'), type: 'number' },
        ],
        private: ['expected_pay'],
      },
    },
  },
  {
    id: 'onboarding',
    icon: 'onboarding',
    name: t('Nhập môn & hồ sơ nhân viên', 'Onboarding & employee files', '入职与员工档案'),
    summary: t(
      'Đủ giấy tờ mới được nhận việc; hồ sơ nhân viên ghi nguồn từng thông tin, tự nhắc thử việc, CCCD, hợp đồng sắp hết hạn.',
      'No start without the papers; employee files record each value’s source and remind before probation, ID, and contract dates.',
      '材料齐全才能到岗；员工档案每个字段有来源，试用期、证件、合同到期自动提醒。'
    ),
    goal: {
      vi: `Không ai bắt đầu làm việc khi thiếu giấy tờ, và không hồ sơ nào bị nhầm người.
- Mỗi người mới là một công việc và một hồ sơ nhân viên; mã nhân viên là khóa. Không bao giờ ghép tài liệu theo tên hay tên tệp.
- Đọc hợp đồng, CCCD, giấy khám sức khỏe tải lên và đề xuất thông tin vào hồ sơ bằng propose_record, ghi nguồn. Khi tài liệu mới khác thông tin cũ, để cả hai cho Nhân sự chọn.
- "Đã lưu" không phải "đã kiểm tra": chỉ chuyển sang Kiểm tra khi đủ ba tài liệu, Nhân sự xác nhận mới là đã đến.
- Lương và số CCCD là riêng tư, không nhắc trong hội thoại chung. Ngày nhận việc thay đổi thì cập nhật và nói rõ hạn nào đổi theo.`,
      en: `Nobody starts without their papers, and no file lands on the wrong person.
- Each newcomer is a task and an employee record; the employee number is the key. Never match documents by name or file name.
- Read uploaded contracts, IDs, and health checks and propose values to the record with propose_record, citing the source. When a new document disagrees with a value, keep both for HR to choose.
- Filed is not verified: move to Verifying only with all three documents; arrival counts only when HR confirms.
- Salary and ID numbers are private; never mention them in shared chat. When the start date moves, update it and say which deadlines moved with it.`,
      zh: `材料不齐不到岗，档案不会归错人。
- 每位新人是一个任务和一份员工档案，以工号为准。绝不按姓名或文件名匹配材料。
- 阅读上传的合同、身份证件和体检报告，用 propose_record 把内容建议进档案并注明来源。新材料与已有内容不一致时，两者都保留，由人事选择。
- “已归档”不等于“已核实”：三份材料齐全才进入核实，人事确认才算到岗。
- 薪资和证件号码属于隐私，不在共享对话里提及。入职日期变动时更新它，并说明哪些期限随之变化。`,
    },
    spec: {
      title: t('Nhập môn', 'Onboarding', '入职'),
      privacy: 'own',
      self_approve: true,
      stages: [
        { id: 'collecting', label: t('Thu giấy tờ', 'Collecting papers', '收集材料'), sla_days: 5 },
        { id: 'verifying', label: t('Kiểm tra', 'Verifying', '核实中'), sla_days: 2 },
        { id: 'arrived', label: t('Đã đến làm', 'Started', '已到岗'), final: true },
        { id: 'cancelled', label: t('Đã hủy', 'Cancelled', '已取消'), final: true },
      ],
      fields: [
        { id: 'position', label: t('Vị trí', 'Position', '岗位'), type: 'text' },
        { id: 'start', label: t('Ngày nhận việc', 'Start date', '入职日期'), type: 'date' },
        { id: 'contract', label: t('Hợp đồng', 'Contract', '劳动合同'), type: 'file' },
        { id: 'id_doc', label: t('CCCD', 'ID card', '身份证件'), type: 'file' },
        { id: 'health', label: t('Giấy khám sức khỏe', 'Health check', '体检报告'), type: 'file' },
      ],
      roles: [{ id: 'hr', label: t('Nhân sự', 'HR', '人事') }],
      actions: [
        { id: 'verify', label: t('Gửi kiểm tra', 'Send to verify', '提交核实'), from: ['collecting'], to: 'verifying', by: ['assignee', 'manager', 'role:hr'], requires: ['contract', 'id_doc', 'health'] },
        { id: 'back', label: t('Trả lại bổ sung', 'Send back', '退回补充'), from: ['verifying'], to: 'collecting', by: ['manager', 'role:hr'], note: true },
        { id: 'arrive', label: t('Xác nhận đã đến', 'Confirm start', '确认到岗'), from: ['verifying'], to: 'arrived', by: ['manager', 'role:hr'], requires: ['start'] },
        { id: 'cancel', label: cancel, from: ['collecting', 'verifying'], to: 'cancelled', by: ['manager', 'role:hr'], note: true },
      ],
      dashboard: { type: 'dates', question: t('Ai sắp vào làm?', 'Who is starting soon?', '谁快要入职了？'), example: { ...t('Trần Minh vào làm ngày 5 tháng 1', 'Trần Minh starts on 5 January', '陈明 1 月 5 日入职'), fr: 'Trần Minh commence le 5 janvier', ja: 'Trần Minh さんが1月5日に入社します', ru: 'Trần Minh выходит на работу 5 января' } },
      remind_days: [3, 0],
      due_from: { field: 'start', days: 0 },
      records: {
        label: t('Nhân viên', 'Employees', '员工'),
        title: 'name',
        key: ['code'],
        fields: [
          { id: 'name', label: t('Họ tên', 'Name', '姓名'), type: 'text' },
          { id: 'code', label: t('Mã nhân viên', 'Employee no.', '工号'), type: 'text' },
          { id: 'department', label: t('Bộ phận', 'Department', '部门'), type: 'text' },
          { id: 'position', label: t('Vị trí', 'Position', '岗位'), type: 'text' },
          { id: 'start', label: t('Ngày vào làm', 'Start date', '入职日期'), type: 'date' },
          { id: 'probation_end', label: t('Hết thử việc', 'Probation ends', '试用期结束'), type: 'date' },
          { id: 'id_expiry', label: t('CCCD hết hạn', 'ID expires', '证件到期'), type: 'date' },
          { id: 'contract_end', label: t('Hết hạn hợp đồng', 'Contract ends', '合同到期'), type: 'date' },
          { id: 'id_number', label: t('Số CCCD', 'ID number', '证件号'), type: 'text' },
          { id: 'salary', label: t('Lương cơ bản', 'Base salary', '基本工资'), type: 'number' },
        ],
        track: [
          { field: 'probation_end', days: 14 },
          { field: 'id_expiry', days: 30 },
          { field: 'contract_end', days: 45 },
        ],
        private: ['id_number', 'salary'],
      },
    },
  },
  {
    id: 'contracts',
    icon: 'contracts',
    name: t('Hợp đồng & giấy phép', 'Contracts & permits', '合同与证照'),
    summary: t(
      'Hợp đồng, giấy phép, bảo hiểm: tự đọc ngày hết hạn, so sánh phiên bản mới, nhắc trước theo ngày làm việc.',
      'Contracts, permits, insurance: expiry read from the file, new versions compared, reminders in working days.',
      '合同、许可证、保险：自动读取到期日，新版本自动对比，按工作日提前提醒。'
    ),
    goal: {
      vi: `Không để hợp đồng, giấy phép hay bảo hiểm nào hết hạn mà không ai biết.
- Mỗi tệp tải lên: đọc bên ký, giá trị, ngày hết hạn và thời hạn báo trước; đề xuất hồ sơ hợp đồng bằng propose_record (số hợp đồng là khóa).
- Hồ sơ tự tạo công việc nháp trước ngày hết hạn; người phụ trách xác nhận.
- Khi có phiên bản mới, nói rõ điều gì thay đổi (giá, thời hạn, điều khoản) và trích dẫn cả hai phiên bản.
- Gia hạn hay chấm dứt do người phụ trách quyết định; bạn chỉ chuẩn bị thông tin và bản nháp.`,
      en: `Never let a contract, permit, or insurance policy expire unnoticed.
- For each file uploaded: read the parties, value, expiry, and notice period, and propose its contract record with propose_record (the contract number is the key).
- The record drafts a task before the expiry; its owner confirms it.
- When a new version arrives, say what changed (price, term, clauses) and cite both versions.
- Renewing or ending is the owner's decision; you prepare the facts and the drafts.`,
      zh: `不让任何合同、许可证或保险在无人知晓时到期。
- 每份上传的文件：读出签约方、金额、到期日和通知期，用 propose_record 建议它的合同档案（以合同编号为准）。
- 档案会在到期前起草任务，由负责人确认。
- 有新版本时，说明变了什么（价格、期限、条款），并引用两个版本。
- 续签还是终止由负责人决定；你只准备事实和草稿。`,
    },
    spec: {
      title: t('Gia hạn', 'Renewals', '续签'),
      privacy: 'space',
      self_approve: true,
      stages: [
        { id: 'active', label: t('Còn hiệu lực', 'Active', '有效') },
        { id: 'renewing', label: t('Đang gia hạn', 'Renewing', '续签中'), sla_days: 10 },
        { id: 'renewed', label: t('Đã gia hạn', 'Renewed', '已续签'), final: true },
        { id: 'ended', label: t('Đã kết thúc', 'Ended', '已终止'), final: true },
      ],
      fields: [
        { id: 'party', label: t('Đối tác', 'Counterparty', '对方'), type: 'text' },
        { id: 'value', label: t('Giá trị (VND)', 'Value (VND)', '金额 (VND)'), type: 'number' },
        { id: 'new_contract', label: t('Bản mới đã ký', 'Signed renewal', '新签文件'), type: 'file' },
      ],
      roles: [{ id: 'legal', label: t('Pháp chế', 'Legal', '法务') }],
      actions: [
        { id: 'renew', label: t('Bắt đầu gia hạn', 'Start renewal', '开始续签'), from: ['active'], to: 'renewing', by: ['assignee', 'manager'] },
        { id: 'renewed', label: t('Xác nhận gia hạn', 'Confirm renewal', '确认续签'), from: ['renewing'], to: 'renewed', by: ['manager', 'role:legal'], requires: ['new_contract'] },
        { id: 'end', label: t('Kết thúc', 'End it', '终止'), from: ['active', 'renewing'], to: 'ended', by: ['manager'], note: true },
      ],
      dashboard: { type: 'dates', question: t('Hợp đồng và giấy phép của bạn ở đâu?', 'Where are your contracts and permits?', '把合同和证照拖进来'), example: { ...t('Hợp đồng nào sẽ tăng giá năm sau?', 'Which contracts go up next year?', '哪些合同明年要涨价？'), fr: 'Quels contrats augmentent l’an prochain ?', ja: '来年値上がりする契約はどれですか？', ru: 'Какие договоры подорожают в следующем году?' } },
      remind_days: [30, 7, 0],
      draft_from_files: true,
      records: {
        label: t('Hợp đồng & giấy phép', 'Contracts & permits', '合同与证照'),
        title: 'name',
        key: ['number'],
        fields: [
          { id: 'name', label: t('Tên', 'Name', '名称'), type: 'text' },
          { id: 'number', label: t('Số hiệu', 'Number', '编号'), type: 'text' },
          {
            id: 'kind',
            label: t('Loại', 'Kind', '类型'),
            type: 'select',
            options: [t('Hợp đồng NCC', 'Supplier contract', '供应商合同'), t('Thuê', 'Lease', '租赁'), t('Giấy phép', 'Permit', '许可证'), t('Bảo hiểm', 'Insurance', '保险')],
          },
          { id: 'party', label: t('Đối tác', 'Counterparty', '对方'), type: 'text' },
          { id: 'value', label: t('Giá trị (VND)', 'Value (VND)', '金额 (VND)'), type: 'number' },
          { id: 'expiry', label: t('Ngày hết hạn', 'Expires', '到期日'), type: 'date' },
        ],
        track: [{ field: 'expiry', days: 60 }],
      },
    },
  },
  {
    id: 'relations',
    icon: 'relations',
    name: t('Quan hệ lao động', 'Employee relations', '员工关系'),
    summary: t(
      'Nghỉ việc, kỷ luật, tai nạn lao động: theo đúng nhánh thủ tục, có pháp chế xác nhận, nghỉ việc tự mở bàn giao.',
      'Leaving, discipline, injuries: the right procedure for each case, signed off by legal, and leaving starts a handover.',
      '离职、纪律、工伤：按类型走不同程序，法务确认后才能推进，离职自动发起交接。'
    ),
    goal: {
      vi: `Xử lý việc nghỉ việc, kỷ luật và tai nạn lao động đúng thủ tục, có bằng chứng.
- Mỗi vụ là một công việc riêng tư; chọn đúng loại vì mỗi loại có thủ tục khác nhau (từ chức, hết hạn không gia hạn, thỏa thuận, công ty chấm dứt, kỷ luật, tai nạn).
- Chỉ tóm tắt sự kiện, mốc thời gian, tài liệu đã có và còn thiếu, kèm trích dẫn. Không bao giờ đưa ra kết luận pháp lý hay mức bồi thường: việc đó do Pháp chế hoặc luật sư.
- Lập dòng thời gian bằng publish_artifact từ hợp đồng, chấm công, tin nhắn và quy định.
- Khi đóng vụ nghỉ việc, sổ theo dõi tự mở bàn giao công việc của người đó; nhắc người phụ trách hoàn tất bàn giao.`,
      en: `Handle leaving, discipline, and workplace injuries by the right procedure, on evidence.
- Each case is a private task; choose its kind, since each kind has its own procedure (resignation, non-renewal, mutual agreement, dismissal, discipline, injury).
- Only summarize facts, dates, documents present and missing, with citations. Never give a legal conclusion or compensation figure: legal or a lawyer decides.
- Build the timeline with publish_artifact from the contract, attendance, messages, and policies.
- Closing a leaving case starts a handover of the person's work in the tracker; remind the owner to finish it.`,
      zh: `按正确程序、凭证据处理离职、纪律和工伤。
- 每个案件是一个私密任务；选对类型，因为每种类型程序不同（辞职、到期不续、协商解除、公司解除、纪律、工伤）。
- 只整理事实、时间点、已有和缺少的材料，并注明出处。绝不给出法律结论或赔偿金额：这由法务或律师决定。
- 用 publish_artifact 根据合同、考勤、消息和制度建立时间线。
- 离职案件结案时，台账会发起此人工作的交接；提醒负责人完成交接。`,
    },
    spec: {
      title: t('Quan hệ lao động', 'Employee relations', '员工关系'),
      privacy: 'own',
      self_approve: true,
      stages: [
        { id: 'intake', label: t('Tiếp nhận', 'Intake', '受理'), sla_days: 2 },
        { id: 'facts', label: t('Thu thập sự kiện', 'Gathering facts', '整理事实'), sla_days: 5 },
        { id: 'legal', label: t('Pháp chế xem xét', 'Legal review', '法务审核'), sla_days: 5 },
        { id: 'decided', label: t('Đã quyết định', 'Decided', '已决定'), sla_days: 10 },
        { id: 'closed', label: t('Đã đóng', 'Closed', '已结案'), final: true },
        { id: 'withdrawn', label: t('Đã rút', 'Withdrawn', '已撤回'), final: true },
      ],
      fields: [
        {
          id: 'kind',
          label: t('Loại vụ việc', 'Case type', '案件类型'),
          type: 'select',
          options: [
            t('Xin nghỉ việc', 'Resignation', '主动辞职'),
            t('Hết hạn không gia hạn', 'Not renewed', '到期不续'),
            t('Thỏa thuận chấm dứt', 'Mutual agreement', '协商解除'),
            t('Công ty chấm dứt', 'Dismissal', '企业解除'),
            t('Kỷ luật', 'Discipline', '纪律处分'),
            t('Tai nạn lao động', 'Workplace injury', '工伤'),
          ],
        },
        { id: 'employee', label: t('Nhân viên', 'Employee', '当事员工'), type: 'person' },
        { id: 'last_day', label: t('Ngày làm cuối', 'Last day', '最后工作日'), type: 'date' },
        { id: 'evidence', label: t('Hồ sơ bằng chứng', 'Evidence', '证据材料'), type: 'file' },
        { id: 'legal_opinion', label: t('Ý kiến pháp chế', 'Legal opinion', '法务意见'), type: 'file' },
      ],
      roles: [
        { id: 'hr', label: t('Nhân sự', 'HR', '人事') },
        { id: 'legal', label: t('Pháp chế', 'Legal', '法务') },
      ],
      actions: [
        { id: 'gather', label: t('Bắt đầu thu thập', 'Start gathering', '开始整理'), from: ['intake'], to: 'facts', by: ['assignee', 'manager', 'role:hr'], requires: ['kind', 'employee'] },
        { id: 'to_legal', label: t('Gửi pháp chế', 'Send to legal', '提交法务'), from: ['facts'], to: 'legal', by: ['assignee', 'manager', 'role:hr'], requires: ['evidence'] },
        { id: 'decide', label: t('Pháp chế xác nhận', 'Legal signs off', '法务确认'), from: ['legal'], to: 'decided', by: ['role:legal'], requires: ['legal_opinion'], note: true },
        { id: 'more_facts', label: t('Cần thêm sự kiện', 'Needs more facts', '补充事实'), from: ['legal'], to: 'facts', by: ['role:legal', 'manager'], note: true },
        {
          id: 'close_leave',
          label: t('Đóng và bàn giao', 'Close and hand over', '结案并交接'),
          from: ['decided'],
          to: 'closed',
          by: ['manager', 'role:hr'],
          requires: ['last_day'],
          if: { field: 'kind', op: 'in', values: [t('Xin nghỉ việc', 'Resignation', '主动辞职'), t('Hết hạn không gia hạn', 'Not renewed', '到期不续'), t('Thỏa thuận chấm dứt', 'Mutual agreement', '协商解除'), t('Công ty chấm dứt', 'Dismissal', '企业解除')] },
          handover: 'employee',
        },
        {
          id: 'close',
          label: t('Đóng vụ việc', 'Close case', '结案'),
          from: ['decided'],
          to: 'closed',
          by: ['manager', 'role:hr'],
          if: { field: 'kind', op: 'in', values: [t('Kỷ luật', 'Discipline', '纪律处分'), t('Tai nạn lao động', 'Workplace injury', '工伤')] },
        },
        { id: 'withdraw', label: t('Rút lại', 'Withdraw', '撤回'), from: ['intake', 'facts', 'legal'], to: 'withdrawn', by: ['requester', 'manager'], note: true },
      ],
      dashboard: { type: 'progress', question: t('Có việc gì cần xử lý?', 'What needs handling?', '有什么事需要处理？'), example: { ...t('Nguyễn Hà xin nghỉ việc cuối tháng', 'Nguyễn Hà is resigning at the end of the month', '阮霞月底要离职'), fr: 'Nguyễn Hà démissionne à la fin du mois', ja: 'Nguyễn Hà さんが月末に退職します', ru: 'Nguyễn Hà увольняется в конце месяца' } },
      remind_days: [3, 0],
    },
  },
  {
    id: 'payroll',
    icon: 'payroll',
    name: t('Lương & bảo hiểm Việt Nam', 'Vietnam payroll & contributions', '越南薪酬与法定缴费'),
    summary: t(
      'Mỗi kỳ lương nhập từ hệ thống hoặc Excel sẵn có, được đối soát thuế TNCN và BHXH bằng công cụ, duyệt rồi mới chi.',
      'Each payroll batch is imported from your payroll system or Excel, checked for PIT and social insurance with tools, approved, then paid.',
      '每期工资从现有薪酬系统或 Excel 导入，用工具核对个税和社保，审批后才发放。'
    ),
    goal: {
      vi: `Mỗi kỳ lương đúng, đủ, đúng hạn và giải thích được từng con số.
- Mỗi kỳ lương (theo tháng, theo pháp nhân) là một công việc. Bảng lương được NHẬP từ hệ thống tính lương hoặc Excel của khách hàng; Ebox không tự tính lương từ đầu.
- Không bao giờ tự nhẩm thuế TNCN, BHXH, BHYT, BHTN hay KPCĐ. Luôn dùng công cụ vn_payroll_calc để tính lại và payroll_check để đối soát bảng lương nhập vào; báo từng dòng lệch kèm số tiền và lý do.
- Người nước ngoài và người Việt khác nhau: cư trú hay không cư trú thuế, biểu thuế lũy tiến hay 20%, BHXH bắt buộc theo hợp đồng và giấy phép lao động. Hỏi rõ khi thiếu quốc tịch, tình trạng cư trú hay loại hợp đồng.
- Mọi kết luận về chính sách phải trích nguồn (văn bản, điều, ngày hiệu lực) và mức lương tối thiểu vùng, mức trần đóng đang áp dụng.
- Đối soát xong thì đính kèm báo cáo vào trường Báo cáo đối soát. Duyệt và chi là việc của người; không bao giờ nói đã duyệt hay đã chi khi sổ theo dõi chưa ghi.
- Lương từng người là riêng tư: không nêu trong hội thoại chung, chỉ nói tổng và số dòng lệch.`,
      en: `Every payroll run correct, complete, on time, and every number explainable.
- Each payroll batch (per month, per legal entity) is a task. The payroll is IMPORTED from the client's payroll system or Excel; Ebox does not compute payroll from scratch.
- Never compute PIT, social, health, or unemployment insurance or union fees in your head. Always recompute with the vn_payroll_calc tool and reconcile the imported sheet with payroll_check; report every differing line with the amount and the reason.
- Foreign and Vietnamese employees differ: tax resident or not, progressive rates or 20% flat, compulsory social insurance by contract and work permit. Ask when nationality, residence, or contract type is missing.
- Cite the source of every policy conclusion (document, article, effective date) and the regional minimum wage and contribution caps in force.
- After checking, attach the report to the Check report field. Approving and paying are people's acts; never say a batch is approved or paid before the tracker records it.
- Individual pay is private: never repeat it in shared chat; give totals and the count of differing lines.`,
      zh: `每期工资准确、完整、按时，每个数字都说得清。
- 每期工资（按月、按法人主体）是一个任务。工资表从客户现有的薪酬系统或 Excel 导入；Ebox 不从零计算工资。
- 绝不心算个税、社保、医保、失业险或工会费。一律用 vn_payroll_calc 工具复算，用 payroll_check 核对导入的工资表；逐行报告差异的金额和原因。
- 外籍与本地员工规则不同：税务居民与否、累进税率还是 20% 统一税率、按劳动合同和工作许可缴纳社保。缺少国籍、居住状态或合同类型时先问清楚。
- 每个政策结论都注明出处（文件、条款、生效日期）以及现行的区域最低工资和缴费上限。
- 核对完成后把报告放进“核对报告”字段。审批和发放由人完成；台账没有记录之前，绝不说已审批或已发放。
- 个人工资属于隐私：不在共享对话里提及，只说总额和差异行数。`,
    },
    spec: {
      title: t('Kỳ lương', 'Payroll batches', '工资批次'),
      privacy: 'own',
      self_approve: true,
      stages: [
        { id: 'imported', label: t('Đã nhập', 'Imported', '已导入'), sla_days: 1 },
        { id: 'checking', label: t('Đang đối soát', 'Checking', '核对中'), sla_days: 2 },
        { id: 'approval', label: t('Chờ duyệt', 'To approve', '待审批'), sla_days: 2 },
        { id: 'approved', label: t('Chờ chi trả', 'To pay', '待发放'), sla_days: 3 },
        { id: 'paid', label: t('Đã chi trả', 'Paid', '已发放'), final: true },
        { id: 'cancelled', label: t('Đã hủy', 'Cancelled', '已取消'), final: true },
      ],
      fields: [
        { id: 'period', label: t('Kỳ lương', 'Pay period', '工资期间'), type: 'text' },
        { id: 'entity', label: t('Pháp nhân', 'Legal entity', '法人主体'), type: 'text' },
        {
          id: 'staff',
          label: t('Đối tượng', 'Employees', '员工类型'),
          type: 'select',
          options: [t('Người Việt', 'Vietnamese', '本地籍'), t('Người nước ngoài', 'Foreign', '外籍'), t('Cả hai', 'Both', '本地与外籍')],
        },
        { id: 'headcount', label: t('Số người', 'Headcount', '人数'), type: 'number' },
        { id: 'gross', label: t('Tổng lương gộp (VND)', 'Total gross (VND)', '应发总额 (VND)'), type: 'number' },
        { id: 'source', label: t('Bảng lương nhập', 'Imported payroll', '导入的工资表'), type: 'file' },
        { id: 'check_report', label: t('Báo cáo đối soát', 'Check report', '核对报告'), type: 'file' },
        { id: 'payment', label: t('Chứng từ chi', 'Payment proof', '付款凭证'), type: 'file' },
      ],
      roles: [
        { id: 'hr', label: t('Nhân sự', 'HR', '人事') },
        { id: 'accounting', label: t('Kế toán', 'Accounting', '会计') },
      ],
      actions: [
        { id: 'check', label: t('Bắt đầu đối soát', 'Start checking', '开始核对'), from: ['imported'], to: 'checking', by: ['assignee', 'manager', 'role:hr'], requires: ['period', 'source'] },
        { id: 'submit', label: t('Trình duyệt', 'Send for approval', '提交审批'), from: ['checking'], to: 'approval', by: ['assignee', 'manager', 'role:hr'], requires: ['check_report', 'gross'] },
        { id: 'approve', label: t('Duyệt kỳ lương', 'Approve payroll', '批准工资'), from: ['approval'], to: 'approved', by: ['manager'], note: true },
        { id: 'back', label: t('Trả lại đối soát', 'Send back', '退回核对'), from: ['approval'], to: 'checking', by: ['manager'], note: true },
        { id: 'pay', label: t('Xác nhận đã chi', 'Confirm paid', '确认已发放'), from: ['approved'], to: 'paid', by: ['role:accounting', 'manager'], requires: ['payment'] },
        { id: 'cancel', label: cancel, from: ['imported', 'checking', 'approval'], to: 'cancelled', by: ['manager'], note: true },
      ],
      dashboard: { type: 'period', field: 'period', question: t('Bảng lương tháng này ở đâu?', 'Where is this month’s payroll?', '把这个月的工资表拖进来'), example: { ...t('Vì sao tổng lương tháng này cao hơn?', 'Why is this month’s total higher?', '为什么这个月总额比上月多？'), fr: 'Pourquoi le total de ce mois est-il plus élevé ?', ja: '今月の総額が先月より多いのはなぜですか？', ru: 'Почему в этом месяце общая сумма больше?' } },
      remind_days: [3, 1, 0],
      dedupe: ['period', 'entity'],
      // The roster a payslip is matched to: bind a record to an account and that person sees their own pay and profile.
      records: {
        label: t('Hồ sơ nhân viên', 'Employee roster', '员工花名册'),
        title: 'name',
        key: ['code'],
        fields: [
          { id: 'code', label: t('Mã nhân viên', 'Employee code', '工号'), type: 'text' },
          { id: 'name', label: t('Họ tên', 'Name', '姓名'), type: 'text' },
          { id: 'email', label: t('Email', 'Email', '邮箱'), type: 'text' },
          { id: 'phone', label: t('Điện thoại', 'Phone', '电话'), type: 'text' },
          { id: 'position', label: t('Chức danh', 'Position', '岗位'), type: 'text' },
          {
            id: 'nationality',
            label: t('Quốc tịch', 'Nationality', '国籍'),
            type: 'select',
            options: [t('Người Việt', 'Vietnamese', '本地籍'), t('Người nước ngoài', 'Foreign', '外籍')],
          },
          {
            id: 'region',
            label: t('Vùng lương tối thiểu', 'Minimum-wage region', '最低工资区域'),
            type: 'select',
            options: [t('Vùng I', 'Region I', '一类地区'), t('Vùng II', 'Region II', '二类地区'), t('Vùng III', 'Region III', '三类地区'), t('Vùng IV', 'Region IV', '四类地区')],
          },
          { id: 'dependents', label: t('Số người phụ thuộc', 'Dependents', '赡养人数'), type: 'number' },
          { id: 'birthday', label: t('Ngày sinh', 'Date of birth', '出生日期'), type: 'date' },
          { id: 'start', label: t('Ngày vào làm', 'Start date', '入职日期'), type: 'date' },
          { id: 'base_salary', label: t('Lương cơ bản (VND)', 'Base salary (VND)', '基本工资 (VND)'), type: 'number' },
          { id: 'bank_account', label: t('Tài khoản ngân hàng', 'Bank account', '银行账户'), type: 'text' },
        ],
        private: ['dependents', 'birthday', 'base_salary', 'bank_account'],
      },
    },
  },
  {
    id: 'compliance',
    icon: 'compliance',
    name: t('Chuyên gia pháp lý Việt Nam', 'Vietnam legal expert', '越南法务专家'),
    summary: t(
      'Hỏi đáp luật lao động, rà soát rủi ro và mô phỏng vụ việc: mỗi câu trả lời dẫn đúng điều luật, pháp chế xác nhận.',
      'Labour-law questions, risk reviews, and case simulations: every answer cites the article, and legal signs off.',
      '劳动法咨询、风险评估和案例模拟：每个答复都引用具体条款，由法务确认。'
    ),
    goal: {
      vi: `Trả lời câu hỏi lao động đúng luật Việt Nam, có trích dẫn, và nói rõ mức độ chắc chắn.
- Mỗi câu hỏi, đợt rà soát rủi ro hay mô phỏng vụ việc là một công việc; chọn đúng Loại.
- Luôn tra bằng labor_law_search, đọc nguyên văn bằng labor_law_article, rồi trả lời kèm số điều, khoản, văn bản và ngày hiệu lực (ví dụ \"Điều 36 khoản 1 Bộ luật Lao động 2019\"). Không trích được thì nói không tìm thấy, không suy đoán.
- Phân biệt luật với quy định nội bộ trong thư mục; khi hai bên khác nhau thì nêu cả hai và chỉ ra rủi ro.
- Mô phỏng vụ việc: liệt kê sự kiện, căn cứ, lập luận hai phía và kết quả có thể xảy ra, và ghi rõ \"Chỉ để tham khảo, không phải ý kiến pháp lý\".
- Đặt mức rủi ro (Thấp, Trung bình, Cao) theo căn cứ. Pháp chế xác nhận mới là câu trả lời chính thức; đáp án đã xác nhận thì đề xuất lưu vào knowledge/.`,
      en: `Answer labour questions by Vietnamese law, with citations, and say how sure the answer is.
- Each question, risk review, or case simulation is a task; choose its Kind.
- Always search with labor_law_search, read the text with labor_law_article, and answer citing the article, clause, instrument, and effective date (such as \"Article 36(1), Labour Code 2019\"). When nothing can be cited, say so; never guess.
- Keep the law apart from the company's own rules in the folder; when they differ, state both and the risk.
- Case simulations list the facts, the grounds, both sides' arguments, and the likely outcomes, labelled \"Reference only, not legal advice\".
- Set the Risk level (Low, Medium, High) from the grounds. An answer is official only once legal signs it off; then propose saving it to knowledge/.`,
      zh: `按越南法律回答劳动问题，注明出处，并说明把握程度。
- 每个咨询、风险评估或案例模拟是一个任务；选对类型。
- 一律先用 labor_law_search 检索、用 labor_law_article 阅读原文，回答时注明条、款、法规名称和生效日期（如“2019 年劳动法第 36 条第 1 款”）。无法引用时直说找不到，绝不猜测。
- 区分法律和文件夹里的公司制度；两者不一致时都列出并指出风险。
- 案例模拟要列出事实、依据、双方论点和可能结果，并标明“仅供参考，不构成法律意见”。
- 按依据设定风险等级（低、中、高）。法务确认后才是正式答复；确认后建议存入 knowledge/。`,
    },
    spec: {
      title: t('Hỏi đáp & rà soát', 'Questions & reviews', '咨询与评估'),
      privacy: 'own',
      self_approve: true,
      stages: [
        { id: 'received', label: t('Đã tiếp nhận', 'Received', '已受理'), sla_days: 1 },
        { id: 'research', label: t('Đang tra cứu', 'Researching', '研究中'), sla_days: 3 },
        { id: 'review', label: t('Pháp chế rà soát', 'Legal review', '法务复核'), sla_days: 2 },
        { id: 'answered', label: t('Đã trả lời', 'Answered', '已答复'), final: true },
        { id: 'withdrawn', label: t('Đã rút', 'Withdrawn', '已撤回'), final: true },
      ],
      fields: [
        {
          id: 'kind',
          label: t('Loại', 'Kind', '类型'),
          type: 'select',
          options: [t('Hỏi chính sách', 'Policy question', '政策咨询'), t('Rà soát rủi ro', 'Risk review', '风险评估'), t('Mô phỏng vụ việc', 'Case simulation', '案例模拟')],
        },
        { id: 'topic', label: t('Chủ đề', 'Topic', '主题'), type: 'text' },
        { id: 'risk', label: t('Mức rủi ro', 'Risk level', '风险等级'), type: 'select', options: [t('Thấp', 'Low', '低'), t('Trung bình', 'Medium', '中'), t('Cao', 'High', '高')] },
        { id: 'answer', label: t('Bản trả lời', 'Written answer', '书面答复'), type: 'file' },
      ],
      roles: [{ id: 'legal', label: t('Pháp chế', 'Legal', '法务') }],
      actions: [
        { id: 'research', label: t('Bắt đầu tra cứu', 'Start research', '开始研究'), from: ['received'], to: 'research', by: ['assignee', 'manager', 'role:legal'], requires: ['kind'] },
        { id: 'to_review', label: t('Gửi pháp chế', 'Send to legal', '提交法务'), from: ['research'], to: 'review', by: ['assignee', 'manager', 'role:legal'], requires: ['answer', 'risk'] },
        { id: 'sign_off', label: t('Pháp chế xác nhận', 'Legal signs off', '法务确认'), from: ['review'], to: 'answered', by: ['role:legal', 'manager'], note: true },
        { id: 'more', label: t('Cần tra thêm', 'Needs more research', '需补充研究'), from: ['review'], to: 'research', by: ['role:legal', 'manager'], note: true },
        { id: 'withdraw', label: t('Rút lại', 'Withdraw', '撤回'), from: ['received', 'research', 'review'], to: 'withdrawn', by: ['requester', 'manager'], note: true },
      ],
      dashboard: { type: 'progress', field: 'risk', question: t('Bạn có câu hỏi lao động nào?', 'What is your labour question?', '有什么用工问题？'), example: { ...t('Nhân viên nghỉ không phép năm ngày thì sao?', 'What if someone is absent five days without leave?', '员工旷工五天怎么处理？'), fr: 'Que faire si un employé s’absente cinq jours sans autorisation ?', ja: '無断欠勤が5日続いたらどう対応しますか？', ru: 'Что делать, если сотрудник прогулял пять дней?' } },
      remind_days: [1, 0],
    },
  },
  {
    id: 'recruiting_foreign',
    icon: 'recruiting_foreign',
    name: t('Tuyển nhân viên nước ngoài', 'Hiring foreign staff', '招聘非越南籍员工'),
    summary: t(
      'Ứng viên nước ngoài từ CV đến thẻ tạm trú: phỏng vấn, giấy phép lao động, TRC, đủ giấy tờ mới nhận việc.',
      'Foreign candidates from CV to residence card: interviews, work permit, TRC, and no start without the papers.',
      '外籍候选人从简历到暂住证：面试、工作许可、暂住证，材料齐全才入职。'
    ),
    goal: {
      vi: `Tuyển người nước ngoài đúng người, đủ giấy phép, đúng hạn.
- Mỗi ứng viên là một công việc và một hồ sơ (số hộ chiếu là khóa). Trùng hộ chiếu thì báo, không tạo hồ sơ thứ hai.
- Đánh giá như tuyển dụng thường: đọc CV theo yêu cầu vị trí, mỗi nhận xét trích câu trong CV, không tự loại ứng viên.
- Sau khi nhận: lập danh sách giấy tờ cho giấy phép lao động (hộ chiếu, bằng cấp, xác nhận kinh nghiệm, lý lịch tư pháp, giấy khám sức khỏe, hợp pháp hóa lãnh sự và dịch công chứng) và nhắc từng thứ còn thiếu; tra điều kiện và miễn giấy phép bằng labor_law_search khi có công cụ, trích điều luật.
- Theo dõi ngày hết hạn của giấy phép lao động và thẻ tạm trú trong hồ sơ; công việc gia hạn được nháp trước hạn.
- Không hứa thời gian cơ quan nhà nước xử lý; nêu thời hạn theo quy định kèm nguồn. Hộ chiếu và lương là riêng tư.`,
      en: `Hire foreign staff: the right person, fully permitted, on time.
- Each candidate is a task and a record (the passport number is the key). Flag a repeated passport instead of making a second record.
- Assess as in any hiring: read the CV against the role, quote it for every judgement, never reject a candidate yourself.
- After the offer, list the work-permit documents (passport, degree, experience letters, criminal record, health check, consular legalisation and certified translations) and chase each missing one; check conditions and exemptions with labor_law_search when available, citing the article.
- Track work-permit and residence-card (TRC) expiry in the record; renewal tasks are drafted ahead of time.
- Never promise how fast authorities act; give the legal time limit with its source. Passport numbers and pay are private.`,
      zh: `招聘外籍员工：人选对、许可全、按时到岗。
- 每位候选人是一个任务和一份档案（以护照号为准）。护照号重复时提示，不建第二份档案。
- 评估方式与普通招聘相同：对照岗位要求读简历，每条评价引用原文，绝不自行淘汰候选人。
- 录用后列出工作许可所需材料（护照、学历、工作经历证明、无犯罪记录、体检、领事认证及公证翻译），逐项催缺；有工具时用 labor_law_search 核对条件和豁免并注明条款。
- 在档案里跟踪工作许可和暂住证（TRC）到期日；到期前自动起草续办任务。
- 不承诺政府机关的办理速度；只说法定时限并注明出处。护照号和薪资属于隐私。`,
    },
    spec: {
      title: t('Ứng viên nước ngoài', 'Foreign candidates', '外籍候选人'),
      privacy: 'space',
      self_approve: true,
      stages: [
        { id: 'applied', label: t('Đã nộp', 'Applied', '已投递'), sla_days: 3 },
        { id: 'interview', label: t('Phỏng vấn', 'Interview', '面试'), sla_days: 7 },
        { id: 'decision', label: t('Chờ quyết định', 'To decide', '待决定'), sla_days: 3 },
        { id: 'permit', label: t('Xin giấy phép lao động', 'Work permit', '办理工作许可'), sla_days: 20 },
        { id: 'residence', label: t('Xin thẻ tạm trú', 'Residence card (TRC)', '办理暂住证'), sla_days: 10 },
        { id: 'hired', label: t('Đã chuyển nhập môn', 'Sent to onboarding', '已交接入职'), final: true },
        { id: 'rejected', label: t('Không phù hợp', 'Not a fit', '不合适'), final: true },
      ],
      fields: [
        { id: 'position', label: t('Vị trí', 'Position', '岗位'), type: 'text' },
        { id: 'nationality', label: t('Quốc tịch', 'Nationality', '国籍'), type: 'text' },
        { id: 'email', label: t('Email', 'Email', '邮箱'), type: 'text' },
        { id: 'cv', label: t('CV', 'CV', '简历'), type: 'file' },
        {
          id: 'score',
          label: t('Đánh giá', 'Rating', '评价'),
          type: 'select',
          options: [t('Rất phù hợp', 'Strong', '很合适'), t('Phù hợp', 'Good', '合适'), t('Cần cân nhắc', 'Maybe', '待定'), t('Không phù hợp', 'No', '不合适')],
        },
        { id: 'start', label: t('Ngày nhận việc', 'Start date', '入职日期'), type: 'date' },
        { id: 'passport', label: t('Hộ chiếu', 'Passport', '护照'), type: 'file' },
        { id: 'degree', label: t('Bằng cấp', 'Degree', '学历证明'), type: 'file' },
        { id: 'criminal', label: t('Lý lịch tư pháp', 'Criminal record', '无犯罪记录'), type: 'file' },
        { id: 'health', label: t('Giấy khám sức khỏe', 'Health check', '体检报告'), type: 'file' },
        { id: 'work_permit', label: t('Giấy phép lao động', 'Work permit', '工作许可'), type: 'file' },
        { id: 'trc', label: t('Thẻ tạm trú', 'Residence card', '暂住证'), type: 'file' },
      ],
      roles: [
        { id: 'hr', label: t('Nhân sự', 'HR', '人事') },
        { id: 'interviewer', label: t('Người phỏng vấn', 'Interviewer', '面试官') },
      ],
      actions: [
        { id: 'invite', label: t('Mời phỏng vấn', 'Invite to interview', '邀请面试'), from: ['applied'], to: 'interview', by: ['assignee', 'manager', 'role:hr'], requires: ['position', 'cv'] },
        { id: 'review', label: t('Gửi đánh giá', 'Submit review', '提交评价'), from: ['interview'], to: 'decision', by: ['assignee', 'manager', 'role:hr', 'role:interviewer'], requires: ['score'], note: true },
        { id: 'offer', label: t('Nhận và xin giấy phép', 'Offer and apply for permit', '录用并办理许可'), from: ['decision'], to: 'permit', by: ['manager'], requires: ['start', 'nationality'] },
        {
          id: 'permit_done',
          label: t('Đã có giấy phép lao động', 'Work permit granted', '工作许可已获批'),
          from: ['permit'],
          to: 'residence',
          by: ['assignee', 'manager', 'role:hr'],
          requires: ['passport', 'degree', 'criminal', 'health', 'work_permit'],
        },
        { id: 'arrive', label: t('Đã có thẻ tạm trú', 'TRC issued', '暂住证已办妥'), from: ['residence'], to: 'hired', by: ['manager', 'role:hr'], requires: ['trc'], then: { template: 'onboarding' } },
        { id: 'reject', label: t('Không phù hợp', 'Not a fit', '不合适'), from: ['applied', 'interview', 'decision', 'permit'], to: 'rejected', by: ['manager'], note: true },
      ],
      dashboard: { type: 'funnel', field: 'position', question: t('Bạn muốn tuyển chuyên gia nào?', 'Which foreign specialist do you need?', '想招什么外籍员工？'), example: { ...t('Giấy phép lao động của Kim còn thiếu gì?', 'What is missing for Kim’s work permit?', '金先生的工作许可还缺什么？'), fr: 'Que manque-t-il pour le permis de travail de Kim ?', ja: 'Kim さんの労働許可証に足りないものは？', ru: 'Чего не хватает для разрешения на работу Kim?' } },
      remind_days: [5, 1, 0],
      dedupe: ['email'],
      records: {
        label: t('Hồ sơ người nước ngoài', 'Foreign staff files', '外籍人员档案'),
        title: 'name',
        key: ['passport_no'],
        fields: [
          { id: 'name', label: t('Họ tên', 'Name', '姓名'), type: 'text' },
          { id: 'nationality', label: t('Quốc tịch', 'Nationality', '国籍'), type: 'text' },
          { id: 'passport_no', label: t('Số hộ chiếu', 'Passport no.', '护照号'), type: 'text' },
          { id: 'position', label: t('Vị trí', 'Position', '岗位'), type: 'text' },
          { id: 'email', label: t('Email', 'Email', '邮箱'), type: 'text' },
          { id: 'permit_expiry', label: t('GPLĐ hết hạn', 'Permit expires', '工作许可到期'), type: 'date' },
          { id: 'trc_expiry', label: t('Thẻ tạm trú hết hạn', 'TRC expires', '暂住证到期'), type: 'date' },
          { id: 'expected_pay', label: t('Lương mong muốn', 'Expected pay', '期望薪资'), type: 'number' },
        ],
        track: [
          { field: 'permit_expiry', days: 60 },
          { field: 'trc_expiry', days: 45 },
        ],
        private: ['passport_no', 'expected_pay'],
      },
    },
  },
  {
    id: 'studio',
    icon: 'studio',
    name: t('Thiết kế hình ảnh', 'Image studio', '生成图片'),
    summary: t(
      'Poster, bài đăng, ảnh trình chiếu: gửi yêu cầu, Ebox tạo vài phương án, người yêu cầu chọn và xác nhận.',
      'Posters, social posts, slides: send a brief, Ebox generates options, and the requester picks and confirms.',
      '海报、社媒图、演示配图：提交需求，Ebox 生成几个方案，需求人挑选并确认。'
    ),
    goal: {
      vi: `Biến yêu cầu thiết kế thành hình ảnh dùng được ngay, đúng nhận diện của công ty.
- Mỗi yêu cầu là một công việc: mục đích, kích thước, nội dung chữ. Làm ngay; điều gì chưa nói thì tự chọn hợp lý (poster khổ dọc, bài đăng khổ vuông) và cho biết đã chọn gì. Chỉ hỏi bằng ask_user khi không biết ảnh nói về điều gì.
- Tên, màu và logo công ty lấy từ hồ sơ công ty; đặt logo: true để dán logo thật, không vẽ lại. Đọc thêm hướng dẫn nhận diện trong thư mục nếu có. Chữ tiếng Việt phải đúng dấu; kiểm tra lại từng chữ trên ảnh.
- Gọi generate_image một lần với looks để tạo cùng lúc 2–3 phương án khác nhau rõ ràng, nói ngắn gọn khác nhau ở đâu, rồi đề xuất đính kèm phương án được chọn vào trường Thành phẩm.
- Ảnh thẻ dùng id_photo với ảnh do chính người đó gửi; không bao giờ sửa khuôn mặt.
- Không dùng ảnh người khác hay thương hiệu khác khi chưa được phép. Người yêu cầu xác nhận mới là xong.`,
      en: `Turn design requests into images ready to use, on the company's brand.
- Each request is a task: purpose, size, and the words on it. Make it right away; choose sensibly what was not said (portrait for posters, square for posts) and say what you chose. Ask with ask_user only when you cannot tell what the picture is about.
- Take the company's name, colours, and logo from its profile; set logo: true to paste the real logo, never redraw it. Read the brand guide in the folder too, if there is one. Vietnamese text must carry correct diacritics; check every word on the image.
- Call generate_image once with looks to make 2–3 clearly different options at the same time, say briefly how they differ, then suggest attaching the chosen one to the Final image field.
- For ID photos use id_photo on a portrait the person sent; never change the face.
- Never use other people's likeness or other brands without permission. It is done only when the requester confirms.`,
      zh: `把设计需求变成可以直接使用、符合公司形象的图片。
- 每个需求是一个任务：用途、尺寸和图上文字。直接开始做；没说的自己合理决定（海报用竖版，社媒图用方形），并说明选了什么。只有看不出图片要讲什么时，才用 ask_user 问一句。
- 公司名称、颜色和标志取自公司资料；设 logo: true 贴上真实标志，绝不重画。文件夹里有品牌规范时也要读。越南语文字必须带对声调符号；逐字检查图上的文字。
- 只调用一次 generate_image，用 looks 同时生成 2–3 个明显不同的方案，简要说明区别，再建议把选中的方案放进“成品”字段。
- 证件照用 id_photo 处理本人上传的照片，绝不改动五官。
- 未经许可不使用他人肖像或其他品牌。需求人确认后才算完成。`,
    },
    spec: {
      title: t('Yêu cầu thiết kế', 'Design requests', '设计需求'),
      privacy: 'space',
      stages: [
        { id: 'requested', label: t('Yêu cầu mới', 'New request', '新需求'), sla_days: 1 },
        { id: 'making', label: t('Đang tạo', 'Generating', '生成中'), sla_days: 2 },
        { id: 'confirm', label: t('Chờ xác nhận', 'To confirm', '待确认'), sla_days: 2 },
        { id: 'delivered', label: t('Đã giao', 'Delivered', '已交付'), final: true },
        { id: 'cancelled', label: t('Đã hủy', 'Cancelled', '已取消'), final: true },
      ],
      fields: [
        {
          id: 'purpose',
          label: t('Mục đích', 'Purpose', '用途'),
          type: 'select',
          options: [t('Poster', 'Poster', '海报'), t('Mạng xã hội', 'Social post', '社媒图'), t('Trình chiếu', 'Slide', '演示配图'), t('Khác', 'Other', '其他')],
        },
        { id: 'size', label: t('Kích thước', 'Size', '尺寸'), type: 'text' },
        { id: 'copy', label: t('Nội dung chữ', 'Text on image', '图上文字'), type: 'text' },
        { id: 'output', label: t('Thành phẩm', 'Final image', '成品'), type: 'file' },
      ],
      roles: [],
      actions: [
        { id: 'start', label: t('Bắt đầu tạo', 'Start', '开始制作'), from: ['requested'], to: 'making', by: ['assignee', 'manager'], requires: ['purpose'] },
        { id: 'deliver', label: t('Gửi xác nhận', 'Send to confirm', '提交确认'), from: ['making'], to: 'confirm', by: ['assignee', 'manager'], requires: ['output'] },
        { id: 'accept', label: t('Xác nhận dùng', 'Accept', '确认采用'), from: ['confirm'], to: 'delivered', by: ['requester', 'manager'] },
        { id: 'redo', label: t('Làm lại', 'Revise', '修改'), from: ['confirm'], to: 'making', by: ['requester', 'manager'], note: true },
        { id: 'cancel', label: cancel, from: ['requested', 'making'], to: 'cancelled', by: ['requester', 'manager'], note: true },
      ],
      dashboard: { type: 'results', field: 'output', question: t('Bạn muốn làm hình gì?', 'What image do you need?', '想做什么图？'), example: { ...t('Poster tuyển dụng dán ở cổng nhà máy', 'A hiring poster for the factory gate', '做一张贴在厂门口的招聘海报'), fr: 'Une affiche de recrutement pour l’entrée de l’usine', ja: '工場の門に貼る求人ポスター', ru: 'Плакат о найме для проходной завода' } },
      remind_days: [1, 0],
    },
  },
  {
    id: 'talent',
    icon: 'talent',
    name: t('Nhân tài & hiệu suất tổ chức', 'Talent & organisation effectiveness', '越南人才与组织人效'),
    summary: t(
      'Giải mã chiến lược, năng lực vị trí, định biên, chọn người nội bộ, đánh giá nhân tài và hiệu suất: mỗi dự án ra một tài liệu để quyết định.',
      'Strategy decoding, competencies, headcount planning, internal selection, talent reviews, and effectiveness: each project ends in a decision document.',
      '战略解码、岗位胜任力、编制规划、内部选人、人才盘点和人效诊断：每个项目产出一份决策材料。'
    ),
    goal: {
      vi: `Giúp lãnh đạo ra quyết định về người và tổ chức dựa trên dữ liệu, không dựa trên cảm tính.
- Mỗi dự án là một công việc có Loại: giải mã chiến lược với trụ sở, năng lực vị trí, giá trị vị trí và định biên, chọn người nội bộ, đánh giá nhân tài, đánh giá quản lý cấp cao, chẩn đoán hiệu suất nhân sự.
- Bắt đầu bằng phạm vi: đơn vị, câu hỏi cần trả lời, người quyết định, dữ liệu sẵn có trong thư mục. Thiếu dữ liệu thì liệt kê cần gì và ai có.
- Dùng phương pháp đã nêu rõ (ví dụ ma trận 9 ô, khung năng lực, chỉ số doanh thu/người, chi phí nhân sự/doanh thu) và trích từng số liệu từ tệp.
- Đầu ra là tài liệu quyết định bằng publish_artifact: phương án, ưu nhược, rủi ro, khuyến nghị; đính kèm vào trường Tài liệu quyết định.
- Đánh giá về cá nhân là riêng tư và chỉ là đề xuất; quyết định thuộc lãnh đạo.`,
      en: `Help leaders decide about people and organisation on data, not impressions.
- Each project is a task with a Kind: strategy decoding with headquarters, role competencies, role value and headcount planning, internal selection, talent review, executive assessment, workforce effectiveness diagnosis.
- Start with scope: the unit, the question to answer, who decides, and the data in the folder. When data is missing, list what is needed and who has it.
- Use a named method (such as the nine-box grid, a competency framework, revenue per head, people cost to revenue) and cite every number to its file.
- The output is a decision document via publish_artifact: options, trade-offs, risks, and a recommendation; attach it to the Decision document field.
- Assessments of individuals are private and only recommendations; leaders decide.`,
      zh: `帮助管理层基于数据而非印象做出人和组织的决策。
- 每个项目是一个带类型的任务：和总部战略解码、岗位胜任力、岗位价值与编制规划、内部选人、人才盘点、高管评估、人效诊断。
- 先界定范围：哪个单位、要回答什么问题、谁做决定、文件夹里有哪些数据。缺数据时列出需要什么、谁有。
- 使用明确的方法（如九宫格、胜任力模型、人均营收、人工成本占营收比），每个数字都注明来源文件。
- 产出是用 publish_artifact 发布的决策材料：方案、利弊、风险和建议；并放进“决策材料”字段。
- 对个人的评估属于隐私，且只是建议；决定由管理层做出。`,
    },
    spec: {
      title: t('Dự án nhân tài', 'Talent projects', '人才项目'),
      privacy: 'own',
      self_approve: true,
      stages: [
        { id: 'scoping', label: t('Xác định phạm vi', 'Scoping', '界定范围'), sla_days: 5 },
        { id: 'analysis', label: t('Đang phân tích', 'Analysing', '分析中'), sla_days: 15 },
        { id: 'review', label: t('Chờ lãnh đạo', 'Leadership review', '待管理层评审'), sla_days: 5 },
        { id: 'decided', label: t('Đã quyết định', 'Decided', '已决策'), final: true },
        { id: 'cancelled', label: t('Đã hủy', 'Cancelled', '已取消'), final: true },
      ],
      fields: [
        {
          id: 'kind',
          label: t('Loại dự án', 'Project kind', '项目类型'),
          type: 'select',
          options: [
            t('Giải mã chiến lược', 'Strategy decoding', '战略解码'),
            t('Năng lực vị trí', 'Role competencies', '岗位胜任力'),
            t('Giá trị vị trí', 'Role value', '岗位价值'),
            t('Chọn người nội bộ', 'Internal selection', '内部选人'),
            t('Đánh giá nhân tài', 'Talent review', '人才盘点'),
            t('Đánh giá quản lý cấp cao', 'Executive assessment', '高管评估'),
            t('Chẩn đoán hiệu suất', 'Effectiveness diagnosis', '人效诊断'),
          ],
        },
        { id: 'unit', label: t('Đơn vị', 'Unit', '范围单位'), type: 'text' },
        { id: 'question', label: t('Câu hỏi cần trả lời', 'Question to answer', '要回答的问题'), type: 'text' },
        { id: 'data', label: t('Dữ liệu đầu vào', 'Input data', '输入数据'), type: 'file' },
        { id: 'deliverable', label: t('Tài liệu quyết định', 'Decision document', '决策材料'), type: 'file' },
      ],
      roles: [
        { id: 'hr', label: t('Nhân sự', 'HR', '人事') },
        { id: 'director', label: t('Giám đốc', 'Director', '总监') },
      ],
      actions: [
        { id: 'analyse', label: t('Bắt đầu phân tích', 'Start analysis', '开始分析'), from: ['scoping'], to: 'analysis', by: ['assignee', 'manager', 'role:hr'], requires: ['kind', 'question'] },
        { id: 'present', label: t('Trình lãnh đạo', 'Present to leaders', '提交管理层'), from: ['analysis'], to: 'review', by: ['assignee', 'manager', 'role:hr'], requires: ['deliverable'] },
        { id: 'decide', label: t('Quyết định', 'Decide', '做出决策'), from: ['review'], to: 'decided', by: ['role:director', 'manager'], note: true },
        { id: 'rework', label: t('Phân tích thêm', 'Needs more analysis', '补充分析'), from: ['review'], to: 'analysis', by: ['role:director', 'manager'], note: true },
        { id: 'cancel', label: cancel, from: ['scoping', 'analysis', 'review'], to: 'cancelled', by: ['manager'], note: true },
      ],
      dashboard: { type: 'results', field: 'deliverable', question: t('Bạn cần quyết định điều gì về nhân sự?', 'What people decision are you facing?', '想弄清楚什么人事问题？'), example: { ...t('Ai có thể làm quản lý xưởng tiếp theo?', 'Who could be the next workshop manager?', '谁适合接任车间主管？'), fr: 'Qui pourrait devenir le prochain chef d’atelier ?', ja: '次の工場現場責任者に適任なのは誰ですか？', ru: 'Кто может стать следующим начальником цеха?' } },
      remind_days: [3, 0],
    },
  },
  {
    id: 'meetings',
    icon: 'meetings',
    name: t('Biên bản cuộc họp', 'Meeting minutes', '会议纪要'),
    summary: t(
      'Ghi âm thành biên bản, chủ trì xác nhận rồi gửi; mỗi việc cần làm trong biên bản thành một công việc nháp.',
      'Recordings become minutes, the chair confirms and publishes them, and every action item becomes a draft task.',
      '录音变成纪要，主持人确认后发布；纪要里的每个待办都成为草稿任务。'
    ),
    goal: {
      vi: `Mỗi cuộc họp có biên bản đúng, đủ, được xác nhận, và mọi việc cần làm đều có người và hạn.
- Mỗi cuộc họp là một công việc: ngày, người tham dự, ghi âm hoặc ghi chú.
- Có ghi âm thì dùng transcribe_audio để chép lời, rồi viết biên bản: mục tiêu, nội dung chính, quyết định, việc cần làm (ai, việc gì, hạn). Chỉ ghi điều có trong ghi âm hoặc ghi chú; chỗ nghe không rõ đánh dấu [không rõ].
- Viết biên bản bằng ngôn ngữ của cuộc họp; khi họp nhiều thứ tiếng thì thêm bản tóm tắt tiếng Việt và tiếng Anh.
- Mỗi việc cần làm thành một công việc nháp bằng draft_task, có người phụ trách và hạn nếu đã nói; người chủ trì xác nhận.
- Biên bản chỉ được gửi sau khi người chủ trì xác nhận.`,
      en: `Every meeting gets correct, complete, confirmed minutes, and every action item has an owner and a date.
- Each meeting is a task: date, attendees, recording or notes.
- With a recording, use transcribe_audio, then write the minutes: purpose, key points, decisions, action items (who, what, by when). Write only what the recording or notes say; mark unclear passages [unclear].
- Write in the meeting's language; for a mixed-language meeting add Vietnamese and English summaries.
- Turn each action item into a draft task with draft_task, with its owner and date when stated; the chair confirms them.
- Minutes are published only after the chair confirms them.`,
      zh: `每次会议都有准确、完整、经确认的纪要，每个待办都有负责人和日期。
- 每次会议是一个任务：日期、参会人、录音或笔记。
- 有录音时先用 transcribe_audio 转写，再写纪要：会议目的、要点、决定、待办（谁、做什么、何时完成）。只写录音或笔记里有的内容；听不清处标注 [不清楚]。
- 用会议使用的语言写；多语言会议另附越南语和英语摘要。
- 每个待办用 draft_task 起草为任务，写明已提到的负责人和日期；由主持人确认。
- 主持人确认后纪要才可发布。`,
    },
    spec: {
      title: t('Cuộc họp', 'Meetings', '会议'),
      privacy: 'space',
      self_approve: true,
      stages: [
        { id: 'scheduled', label: t('Đã lên lịch', 'Scheduled', '已安排') },
        { id: 'drafting', label: t('Đang soạn biên bản', 'Writing minutes', '整理纪要'), sla_days: 1 },
        { id: 'confirm', label: t('Chờ xác nhận', 'To confirm', '待确认'), sla_days: 2 },
        { id: 'done', label: t('Đã xong', 'Done', '已完成'), final: true },
        { id: 'published', label: t('Đã gửi', 'Published', '已发布'), final: true },
        { id: 'cancelled', label: t('Đã hủy', 'Cancelled', '已取消'), final: true },
      ],
      fields: [
        { id: 'date', label: t('Ngày họp', 'Meeting date', '会议日期'), type: 'date' },
        { id: 'chair', label: t('Chủ trì', 'Chair', '主持人'), type: 'person' },
        { id: 'attendees', label: t('Người tham dự', 'Attendees', '参会人'), type: 'text' },
        { id: 'recording', label: t('Ghi âm / ghi chú', 'Recording or notes', '录音或笔记'), type: 'file' },
        { id: 'minutes', label: t('Biên bản', 'Minutes', '会议纪要'), type: 'file' },
      ],
      roles: [],
      actions: [
        { id: 'write', label: t('Soạn biên bản', 'Write minutes', '开始整理'), from: ['scheduled'], to: 'drafting', by: ['assignee', 'manager', 'requester'], requires: ['recording'] },
        { id: 'submit', label: t('Gửi chủ trì xác nhận', 'Send to the chair', '提交主持人确认'), from: ['drafting'], to: 'confirm', by: ['assignee', 'manager', 'requester'], requires: ['minutes', 'chair'] },
        { id: 'publish', label: t('Xác nhận và gửi', 'Confirm and publish', '确认并发布'), from: ['confirm'], to: 'published', by: ['manager', 'requester'] },
        { id: 'revise', label: t('Sửa lại', 'Revise', '修改'), from: ['confirm'], to: 'drafting', by: ['manager', 'requester'], note: true },
        { id: 'finish', label: t('Xong việc này', 'Mark as done', '办完了'), from: ['scheduled'], to: 'done', by: ['assignee', 'manager', 'requester'] },
        { id: 'cancel', label: cancel, from: ['scheduled', 'drafting'], to: 'cancelled', by: ['requester', 'manager'], note: true },
      ],
      dashboard: { type: 'results', field: 'minutes', question: t('Cuộc họp nào cần biên bản?', 'Which meeting needs minutes?', '哪场会议需要纪要？'), example: { ...t('Viết biên bản cuộc họp giao ban sáng nay', 'Write up this morning’s stand-up', '整理今天早会的纪要'), fr: 'Rédiger le compte rendu de la réunion de ce matin', ja: '今朝の朝礼の議事録をまとめて', ru: 'Составить протокол утренней планёрки' } },
      remind_days: [1, 0],
      due_from: { field: 'date', days: 1 },
    },
  },
  {
    id: 'incentives',
    icon: 'incentives',
    name: t('Khen thưởng & động viên', 'Employee incentives', '越南员工激励'),
    summary: t(
      'Đề xuất thưởng, khen thưởng, quà tặng: duyệt theo hạn mức, kế toán chi, mọi khoản có lý do và chứng từ.',
      'Bonus, recognition, and gift proposals: approved by limit, paid by accounting, each with its reason and proof.',
      '奖金、表彰和礼品提案：按金额分级审批，会计发放，每笔都有理由和凭证。'
    ),
    goal: {
      vi: `Khen thưởng kịp thời, công bằng, đúng ngân sách và đúng thuế.
- Mỗi đề xuất là một công việc: ai, hình thức, số tiền (VND), lý do cụ thể gắn với kết quả công việc.
- So với chính sách khen thưởng và ngân sách trong thư mục; chỉ ra đề xuất vượt chính sách hoặc trùng với khoản đã thưởng.
- Quản lý duyệt đến 10.000.000 đ; lớn hơn cần Giám đốc. Kế toán chi khi có chứng từ.
- Thưởng bằng tiền hay hiện vật đều có thể chịu thuế TNCN: không tự nhẩm, dùng vn_payroll_calc khi có, và nhắc Nhân sự đưa vào kỳ lương.
- Gợi ý lời khen ngắn, cụ thể để quản lý gửi. Số tiền từng người là riêng tư.`,
      en: `Recognise people promptly, fairly, within budget, and taxed correctly.
- Each proposal is a task: who, the kind, the amount (VND), and a specific reason tied to results.
- Compare it with the incentive policy and budget in the folder; point out proposals beyond policy or repeating an earlier award.
- Managers approve up to 10,000,000 VND; more needs the director. Accounting pays once the proof is attached.
- Cash and in-kind awards can be subject to PIT: never compute it in your head, use vn_payroll_calc when available, and remind payroll to include it in the pay run.
- Suggest a short, specific note of recognition for the manager to send. Individual amounts are private.`,
      zh: `及时、公平、在预算内、依法计税地激励员工。
- 每个提案是一个任务：给谁、什么形式、金额（VND）、与工作成果挂钩的具体理由。
- 对照文件夹里的激励制度和预算；指出超出制度或与已发奖励重复的提案。
- 主管可批到 10,000,000 đ，超过需要总监批准。凭证齐全后由会计发放。
- 现金和实物奖励都可能需缴个税：绝不心算，有工具时用 vn_payroll_calc，并提醒薪酬专员计入当期工资。
- 建议一段简短具体的表扬语供主管发出。个人金额属于隐私。`,
    },
    spec: {
      title: t('Đề xuất khen thưởng', 'Incentive proposals', '激励提案'),
      privacy: 'own',
      stages: [
        { id: 'proposed', label: t('Chờ duyệt', 'To approve', '待审批'), sla_days: 3 },
        { id: 'approved', label: t('Chờ chi', 'To pay out', '待发放'), sla_days: 7 },
        { id: 'paid', label: t('Đã chi', 'Paid out', '已发放'), final: true },
        { id: 'rejected', label: t('Từ chối', 'Rejected', '已驳回'), final: true },
      ],
      fields: [
        { id: 'employee', label: t('Nhân viên', 'Employee', '员工'), type: 'person' },
        {
          id: 'kind',
          label: t('Hình thức', 'Kind', '形式'),
          type: 'select',
          options: [t('Thưởng tiền', 'Cash bonus', '奖金'), t('Khen thưởng', 'Recognition', '表彰'), t('Quà tặng', 'Gift', '礼品'), t('Khác', 'Other', '其他')],
        },
        { id: 'amount', label: t('Số tiền (VND)', 'Amount (VND)', '金额 (VND)'), type: 'number' },
        { id: 'reason', label: t('Lý do', 'Reason', '理由'), type: 'text' },
        { id: 'payment', label: t('Chứng từ chi', 'Payment proof', '付款凭证'), type: 'file' },
      ],
      roles: [
        { id: 'director', label: t('Giám đốc', 'Director', '总监') },
        { id: 'accounting', label: t('Kế toán', 'Accounting', '会计') },
      ],
      actions: [
        {
          id: 'approve',
          label: t('Duyệt', 'Approve', '批准'),
          from: ['proposed'],
          to: 'approved',
          by: ['manager'],
          if: { field: 'amount', op: 'lte', value: 10_000_000 },
          requires: ['employee', 'kind', 'amount', 'reason'],
        },
        {
          id: 'approve_large',
          label: t('Giám đốc duyệt', 'Director approves', '总监批准'),
          from: ['proposed'],
          to: 'approved',
          by: ['role:director'],
          if: { field: 'amount', op: 'gt', value: 10_000_000 },
          requires: ['employee', 'kind', 'amount', 'reason'],
        },
        { id: 'pay', label: t('Đã chi', 'Mark paid', '确认发放'), from: ['approved'], to: 'paid', by: ['role:accounting'], requires: ['payment'] },
        { id: 'reject', label: t('Từ chối', 'Reject', '驳回'), from: ['proposed', 'approved'], to: 'rejected', by: ['manager', 'role:director'], note: true },
      ],
      dashboard: { type: 'money', field: 'amount', question: t('Bạn muốn thưởng ai?', 'Who do you want to reward?', '想奖励谁？'), example: { ...t('Thưởng tổ kho mỗi người 500 nghìn', 'Give everyone in the warehouse team 500,000', '奖励仓库组每人 50 万'), fr: 'Donner 500 000 dongs à chaque membre de l’équipe de l’entrepôt', ja: '倉庫チームの全員に50万ドンずつ支給', ru: 'Выдать каждому на складе по 500 000 донгов' } },
      remind_days: [2, 0],
      dedupe: ['employee', 'kind', 'amount'],
    },
  },
]

export const SPACE_TEMPLATES: Template[] = [...SPECS, ...OFFICE_SPECS].map((spec) => ({ ...spec, box: (lang: Lang) => compile(spec.id, spec.spec, lang) }))

/** Names built-in desks had before, so a desk still carrying one takes the current name (agents.ts). */
export const FORMER_NAMES: Record<string, T3[]> = {
  studio: [t('Thiết kế hình ảnh', 'Image studio', '越南生成图片')],
  meetings: [t('Biên bản cuộc họp', 'Meeting minutes', '越南会议纪要')],
  recruiting: [t('Tuyển dụng nhân viên Việt Nam', 'Local hiring (Vietnam)', '越南招聘本地籍员工'), t('Tuyển dụng', 'Recruiting', '招聘')],
  recruiting_foreign: [t('Tuyển dụng người nước ngoài', 'Foreign hiring (Vietnam)', '越南招聘外籍员工')],
  compliance: [t('Tuân thủ lao động Việt Nam', 'Vietnam labour compliance', '越南劳动合规')],
}

/** What the picker shows in one language: names, summaries, the goal it fills in, and the shape of its Box. */
export function templateList(lang: Lang) {
  return SPACE_TEMPLATES.map((template) => {
    const box = template.box(lang)
    return {
      id: template.id,
      icon: template.icon,
      name: template.name[lang],
      summary: template.summary[lang],
      goal: template.goal[lang],
      /** The way a task goes, ending in one of the final stages: "New → Doing → Done / Cancelled". */
      flow: `${box.stages.filter((stage) => !stage.final).map((stage) => stage.label).join(' → ')} → ${box.stages.filter((stage) => stage.final).map((stage) => stage.label).join(' / ')}`,
      stages: box.stages.map((stage) => ({ label: stage.label, final: stage.final === true, sla_days: stage.sla_days ?? null })),
      record: box.records?.label ?? null,
      roles: box.roles.map((role) => role.label),
      /** What the Box enforces, so the card can show it as icons: required documents, approvals by amount, follow-ups. */
      features: [
        ...(box.actions.some((action) => action.requires?.some((id) => box.fields.find((field) => field.id === id)?.type === 'file')) ? ['documents'] : []),
        ...(box.actions.some((action) => action.if && 'value' in action.if) ? ['limits'] : []),
        ...(box.stages.some((stage) => stage.sla_days) ? ['sla'] : []),
        ...(box.dedupe || box.records?.key.length ? ['dedupe'] : []),
        ...(box.records?.track || box.draft_from_files ? ['dates'] : []),
        ...(box.actions.some((action) => action.then) ? ['follow_up'] : []),
        ...(box.actions.some((action) => action.handover) ? ['handover'] : []),
        ...(box.records?.private || box.privacy === 'own' ? ['private'] : []),
      ],
    }
  })
}

export function findTemplate(id: unknown): Template | undefined {
  return SPACE_TEMPLATES.find((template) => template.id === id)
}
