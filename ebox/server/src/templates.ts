import type { BoxDefinition, BoxView, FieldType, Principal } from './box.ts'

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
  }[]
  /** Views between "My tasks" and the board. */
  views: { id: string; title: T3; type: BoxView['type']; stages?: string[]; days?: number; field?: string; by?: 'stage' | 'month' | 'assignee' }[]
  remind_days: number[]
  draft_from_files?: true
  self_approve?: true
  dedupe?: string[]
  due_from?: { field: string; days: number }
  records?: { label: T3; fields: FieldSpec[]; title: string; key: string[]; track?: { field: string; days: number }[]; private?: string[] }
}
type TemplateSpec = { id: string; icon: string; name: T3; summary: T3; goal: T3; spec: Spec }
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
  const view = (item: Spec['views'][number]): BoxView => {
    const { title, ...rest } = item
    return { ...rest, title: say(title) }
  }
  const views: BoxView[] = [
    view({ id: 'overview', title: t('Tổng quan', 'Overview', '概览'), type: 'overview' }),
    view({ id: 'mine', title: t('Việc của tôi', 'My tasks', '我的事项'), type: 'list' }),
    ...spec.views.map(view),
    ...(spec.records ? [view({ id: 'records', title: spec.records.label, type: 'records' })] : []),
    view({ id: 'board', title: t('Bảng', 'Board', '看板'), type: 'board' }),
    view({ id: 'calendar', title: t('Lịch', 'Calendar', '日历'), type: 'calendar' }),
    view({ id: 'files', title: t('Tệp mới', 'Files', '文件动态'), type: 'files' }),
  ]
  views[1]!.mine = 'assigned'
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
    views,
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
      views: [{ id: 'due', title: t('Sắp đến hạn', 'Due soon', '即将到期'), type: 'due', days: 7 }],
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
      views: [{ id: 'by_month', title: t('Tiền theo tháng', 'Amount by month', '月度金额'), type: 'stats', field: 'amount', by: 'month' }],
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
    name: t('Tuyển dụng', 'Recruiting', '招聘'),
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
      roles: [{ id: 'hr', label: t('Nhân sự', 'HR', '人事') }],
      actions: [
        { id: 'invite', label: t('Mời phỏng vấn', 'Invite to interview', '邀请面试'), from: ['applied'], to: 'interview', by: ['assignee', 'manager', 'role:hr'], requires: ['position', 'cv'] },
        { id: 'review', label: t('Gửi đánh giá', 'Submit review', '提交评价'), from: ['interview'], to: 'decision', by: ['assignee', 'manager', 'role:hr'], requires: ['score'], note: true },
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
      views: [{ id: 'by_recruiter', title: t('Theo người phụ trách', 'By recruiter', '按招聘人'), type: 'stats', by: 'assignee' }],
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
      views: [{ id: 'due', title: t('Sắp đến ngày', 'Coming up', '即将到期'), type: 'due', days: 30 }],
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
      views: [{ id: 'due', title: t('Sắp hết hạn', 'Expiring soon', '即将到期'), type: 'due', days: 60 }],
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
      views: [{ id: 'open', title: t('Đang xử lý', 'Open cases', '处理中'), type: 'list', stages: ['intake', 'facts', 'legal', 'decided'] }],
      remind_days: [3, 0],
    },
  },
]

export const SPACE_TEMPLATES: Template[] = SPECS.map((spec) => ({ ...spec, box: (lang: Lang) => compile(spec.id, spec.spec, lang) }))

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
