import type { Lang, TemplateSpec } from './templates.ts'

/** The desks for planning, leave, training, and running the office; templates.ts lists them with the rest. */

type T3 = Record<Lang, string>
const t = (vi: string, en: string, zh: string): T3 => ({ vi, en, zh })

const cancel = t('Hủy', 'Cancel', '取消')
const cancelled = { id: 'cancelled', label: t('Đã hủy', 'Cancelled', '已取消'), final: true } as const
const done = { id: 'done', label: t('Xong', 'Done', '已完成'), final: true } as const
const hr = { id: 'hr', label: t('Nhân sự', 'HR', '人事') }
const director = { id: 'director', label: t('Giám đốc', 'Director', '总监') }
const accounting = { id: 'accounting', label: t('Kế toán', 'Accounting', '会计') }
const other = t('Khác', 'Other', '其他')

export const OFFICE_SPECS: TemplateSpec[] = [
  {
    id: 'workforce',
    icon: 'workforce',
    name: t('Hoạch định nhân lực', 'Workforce planning', '人力资源规划'),
    summary: t(
      'Từ kế hoạch kinh doanh tính ra cần bao nhiêu người, thiếu ở đâu và tốn bao nhiêu, để lãnh đạo quyết định.',
      'From the business plan to how many people you need, where you are short, and what it costs, for leaders to decide.',
      '从业务计划推算需要多少人、缺在哪里、要花多少钱，供管理层决策。'
    ),
    goal: {
      vi: `Giúp lãnh đạo quyết định cơ cấu, định biên và ngân sách nhân lực dựa trên số liệu.
- Mỗi kế hoạch là một công việc: đơn vị, thời gian, mục tiêu kinh doanh. Thiếu thì hỏi từng câu bằng ask_user.
- Lấy hiện trạng (số người, nghỉ việc, năng suất, chi phí) từ tệp trong thư mục và trích nguồn; không có thì nói cần gì và ai có.
- Mọi phép tính dùng workforce_forecast, không tự nhẩm. Nêu rõ giả định và đưa ra ba phương án: thận trọng, cơ sở, mở rộng.
- Kết quả là tài liệu quyết định bằng publish_artifact: biểu đồ thiếu/thừa theo vị trí, cơ cấu đề xuất, chi phí theo tháng, rủi ro; đính kèm vào trường Phương án.
- Không nêu tên người bị cắt giảm. Quyết định thuộc lãnh đạo.`,
      en: `Help leaders decide on structure, headcount, and people budget from numbers.
- Each plan is a task: unit, period, and business goal. Ask for what is missing one question at a time with ask_user.
- Take today's picture (headcount, leavers, output, cost) from files in the folder and cite them; when missing, say what is needed and who has it.
- Do every calculation with workforce_forecast, never in your head. State the assumptions and give three cases: cautious, base, growth.
- The result is a decision document via publish_artifact: a chart of shortage or surplus by role, the proposed structure, cost by month, and risks; attach it to the Plan field.
- Never name people to cut. Leaders decide.`,
      zh: `用数据帮助管理层决定组织架构、编制和人力预算。
- 每份规划是一个任务：哪个单位、什么期间、业务目标是什么。缺的用 ask_user 一次问一个问题。
- 现状（人数、离职、产出、成本）从文件夹里的文件取，并注明出处；没有就说明需要什么、谁有。
- 所有计算都用 workforce_forecast，绝不心算。写明假设，给出三种情形：保守、基准、扩张。
- 产出是用 publish_artifact 发布的决策材料：各岗位缺口或富余的图表、建议架构、逐月成本和风险；并放进“规划方案”字段。
- 不点名建议裁撤的人。由管理层决定。`,
    },
    spec: {
      title: t('Kế hoạch nhân lực', 'Workforce plans', '人力规划'),
      privacy: 'own',
      self_approve: true,
      stages: [
        { id: 'collecting', label: t('Thu thập số liệu', 'Collecting numbers', '收集数据'), sla_days: 5 },
        { id: 'forecast', label: t('Đang dự báo', 'Forecasting', '预测中'), sla_days: 5 },
        { id: 'review', label: t('Chờ lãnh đạo', 'Leadership review', '待管理层评审'), sla_days: 5 },
        { id: 'decided', label: t('Đã quyết định', 'Decided', '已决策'), final: true },
        cancelled,
      ],
      fields: [
        { id: 'unit', label: t('Đơn vị', 'Unit', '范围单位'), type: 'text' },
        { id: 'period', label: t('Giai đoạn', 'Period', '规划期间'), type: 'text' },
        { id: 'target', label: t('Mục tiêu kinh doanh', 'Business goal', '业务目标'), type: 'text' },
        { id: 'headcount', label: t('Định biên đề xuất', 'Proposed headcount', '建议编制'), type: 'number' },
        { id: 'budget', label: t('Ngân sách nhân lực (VND)', 'People budget (VND)', '人力预算 (VND)'), type: 'number' },
        { id: 'data', label: t('Dữ liệu đầu vào', 'Input data', '输入数据'), type: 'file' },
        { id: 'plan', label: t('Phương án', 'Plan', '规划方案'), type: 'file' },
      ],
      roles: [hr, director],
      actions: [
        { id: 'start', label: t('Bắt đầu dự báo', 'Start forecasting', '开始预测'), from: ['collecting'], to: 'forecast', by: ['assignee', 'manager', 'role:hr'], requires: ['unit', 'target'] },
        { id: 'present', label: t('Trình lãnh đạo', 'Present to leaders', '提交管理层'), from: ['forecast'], to: 'review', by: ['assignee', 'manager', 'role:hr'], requires: ['plan', 'headcount', 'budget'] },
        { id: 'decide', label: t('Quyết định', 'Decide', '做出决策'), from: ['review'], to: 'decided', by: ['role:director', 'manager'], note: true },
        { id: 'rework', label: t('Tính lại', 'Rework', '重新测算'), from: ['review'], to: 'forecast', by: ['role:director', 'manager'], note: true },
        { id: 'cancel', label: cancel, from: ['collecting', 'forecast', 'review'], to: 'cancelled', by: ['manager'], note: true },
      ],
      dashboard: { type: 'results', field: 'plan', question: t('Kế hoạch kinh doanh sắp tới là gì?', 'What is the business plan?', '接下来的业务计划是什么？'), example: { ...t('Năm sau sản lượng tăng 30%, cần thêm bao nhiêu người?', 'Output grows 30% next year, how many people do we need?', '明年产量增加 30%，需要多少人？'), fr: 'La production augmente de 30 % l’an prochain, combien de personnes faut-il ?', ja: '来年は生産量が30%増えます。何人必要ですか？', ru: 'В следующем году выпуск вырастет на 30%, сколько людей нужно?' } },
      remind_days: [3, 0],
    },
  },
  {
    id: 'training',
    icon: 'training',
    name: t('Đào tạo & phát triển', 'Training & development', '培训与开发'),
    summary: t(
      'Tải tài liệu lên, Ebox hoàn thiện, phát đúng người theo vị trí và biết ai đã học xong.',
      'Upload material, Ebox improves it, hands it to the right roles, and shows who has finished.',
      '上传资料，Ebox 帮你完善，按岗位分发，并看到谁学完了。'
    ),
    goal: {
      vi: `Mọi nhân viên nhận đúng tài liệu cho vị trí của mình và học xong.
- Mỗi khóa là một công việc. Đọc tài liệu gốc rồi viết bản hoàn thiện: mục tiêu, nội dung theo bước, ảnh hoặc ví dụ cần có, 3–5 câu hỏi kiểm tra. Chỉ dùng điều có trong tài liệu và quy định công ty; chỗ thiếu thì đánh dấu và hỏi.
- An toàn, máy móc, hóa chất: giữ nguyên mọi cảnh báo và số liệu; không tự thêm quy trình.
- Viết bằng ngôn ngữ người học dùng. Lưu bản hoàn thiện vào thư mục training/ và đề xuất vào trường Tài liệu học.
- Đề xuất Người học theo vai trò (ví dụ "Kho, Bảo trì"), tên người, hoặc "Tất cả". Người quản lý bấm Phát mới là đã phát.
- Dùng training_progress để trả lời ai chưa học.`,
      en: `Every employee gets the right material for their role and finishes it.
- Each course is a task. Read the source material, then write the improved version: goal, content in steps, pictures or examples it needs, and 3–5 check questions. Use only what the material and the company's rules say; mark and ask about gaps.
- Safety, machines, chemicals: keep every warning and figure as written; never add a procedure of your own.
- Write in the learners' language. Save the improved version in the training/ folder and suggest it for the Course material field.
- Suggest the Learners by role (such as "Warehouse, Maintenance"), by name, or "Everyone". It is handed out only when a manager taps Hand out.
- Use training_progress to answer who has not finished.`,
      zh: `让每位员工拿到适合自己岗位的资料，并且学完。
- 每门课是一个任务。先读原始资料，再写完善版：学习目标、分步骤内容、需要的图片或例子、3–5 道自测题。只用资料和公司制度里有的内容；缺的地方标出来并询问。
- 涉及安全、机器、化学品时，所有警示和数值原样保留，绝不自己添加操作步骤。
- 用学员使用的语言写。完善版存进 training/ 文件夹，并建议填入“学习资料”字段。
- 建议“学员”：按角色（如“仓库, 维修”）、按姓名，或写“全体”。管理员点“分发”才算发出。
- 用 training_progress 回答谁还没学完。`,
    },
    spec: {
      title: t('Khóa học', 'Courses', '课程'),
      privacy: 'space',
      self_approve: true,
      stages: [
        { id: 'material', label: t('Tài liệu gốc', 'Source material', '原始资料'), sla_days: 2 },
        { id: 'improving', label: t('Đang hoàn thiện', 'Improving', '完善中'), sla_days: 3 },
        { id: 'review', label: t('Chờ phát', 'To hand out', '待分发'), sla_days: 2 },
        { id: 'learning', label: t('Đang học', 'Learning', '学习中') },
        { id: 'finished', label: t('Đã kết thúc', 'Finished', '已结束'), final: true },
        cancelled,
      ],
      fields: [
        {
          id: 'kind',
          label: t('Loại', 'Kind', '类型'),
          type: 'select',
          options: [t('Nhân viên mới', 'New employees', '新员工入职'), t('Kỹ năng vị trí', 'Job skills', '岗位技能'), t('An toàn', 'Safety', '安全'), t('Quy định', 'Company rules', '制度'), other],
        },
        { id: 'source', label: t('Tài liệu gốc', 'Source material', '原始资料'), type: 'file' },
        { id: 'material', label: t('Tài liệu học', 'Course material', '学习资料'), type: 'file' },
        { id: 'audience', label: t('Người học', 'Learners', '学员'), type: 'text' },
        { id: 'finish_by', label: t('Học xong trước', 'Finish by', '学完期限'), type: 'date' },
      ],
      roles: [{ id: 'trainer', label: t('Đào tạo', 'Trainer', '培训') }],
      actions: [
        { id: 'improve', label: t('Bắt đầu hoàn thiện', 'Start improving', '开始完善'), from: ['material'], to: 'improving', by: ['assignee', 'manager', 'role:trainer', 'requester'] },
        { id: 'ready', label: t('Sẵn sàng phát', 'Ready to hand out', '准备分发'), from: ['material', 'improving'], to: 'review', by: ['assignee', 'manager', 'role:trainer', 'requester'], requires: ['material'] },
        { id: 'hand_out', label: t('Phát cho người học', 'Hand out', '分发'), from: ['review'], to: 'learning', by: ['manager', 'role:trainer'], requires: ['material', 'audience'] },
        { id: 'revise', label: t('Sửa lại', 'Revise', '修改'), from: ['review'], to: 'improving', by: ['manager', 'role:trainer'], note: true },
        { id: 'finish', label: t('Kết thúc khóa', 'Close the course', '结束课程'), from: ['learning'], to: 'finished', by: ['manager', 'role:trainer'] },
        { id: 'cancel', label: cancel, from: ['material', 'improving', 'review'], to: 'cancelled', by: ['manager', 'requester'], note: true },
      ],
      dashboard: { type: 'learning', question: t('Tài liệu đào tạo của bạn ở đâu?', 'Where is your training material?', '把培训资料拖进来'), example: { ...t('Hoàn thiện tài liệu cho công nhân mới xưởng hàn', 'Improve the material for new welding workers', '完善焊接车间新员工的培训资料'), fr: 'Améliorer le support pour les nouveaux soudeurs', ja: '溶接工場の新人向け資料を仕上げて', ru: 'Доработать материалы для новых сварщиков' } },
      remind_days: [2, 0],
      due_from: { field: 'finish_by', days: 0 },
    },
  },
  {
    id: 'leave',
    icon: 'leave',
    name: t('Nghỉ phép', 'Leave', '请假'),
    summary: t(
      'Nhân viên nói một câu là xin nghỉ được, quản lý chạm một lần để duyệt, số ngày tự cộng.',
      'Employees ask in one sentence, managers approve with one tap, and the days add up by themselves.',
      '员工说一句话就能请假，主管点一下批准，天数自动累计。'
    ),
    goal: {
      vi: `Xin nghỉ nhanh, duyệt đúng người, số ngày luôn đúng.
- Khi ai đó nói muốn nghỉ, dùng request_leave: đổi "thứ Hai tuần sau" thành ngày cụ thể, chọn loại nghỉ; thiếu ngày mới hỏi lại. Nói lại ngày và số ngày làm việc để họ kiểm tra.
- Ai đã nghỉ bao nhiêu ngày, còn bao nhiêu: luôn dùng leave_days, không tự đếm. Công cụ chỉ trả lời điều người hỏi được xem; không cho xem thì nói rõ.
- Lý do nghỉ là riêng tư, nhất là lý do sức khỏe: không nhắc lại cho người khác.
- Phép năm đầu kỳ nhập từ Excel bằng import_records. Quy định nghỉ tra bằng labor_law_search và quy định công ty, có trích dẫn.
- Chỉ người quản lý mới duyệt; không bao giờ nói đã duyệt khi sổ theo dõi chưa ghi.`,
      en: `Leave asked for quickly, approved by the right person, and always counted right.
- When someone says they want time off, use request_leave: turn "next Monday" into a date and choose the kind; ask only when the date is missing. Say the dates and working days back so they can check.
- For how many days someone took or has left, always use leave_days, never count yourself. It answers only what the asker may see; when it refuses, say so.
- Reasons for leave are private, health above all: never repeat them to others.
- Opening balances are imported from Excel with import_records. Look up the rules with labor_law_search and the company's own, with citations.
- Only a manager approves; never say leave is approved before the tracker records it.`,
      zh: `请假要快，批的人要对，天数永远准。
- 有人说想请假时用 request_leave：把“下周一”换算成具体日期，选好类型；缺日期才追问。把日期和工作日天数复述给他核对。
- 谁请了几天、还剩几天：一律用 leave_days 查，绝不自己数。它只回答提问人有权看的内容；被拒绝时要说明。
- 请假原因是隐私，尤其是健康原因，不对别人复述。
- 期初年假余额用 import_records 从 Excel 导入。规定用 labor_law_search 和公司制度查，并注明出处。
- 只有主管能批准；台账没有记录之前，绝不说已批准。`,
    },
    spec: {
      title: t('Đơn nghỉ phép', 'Leave requests', '请假申请'),
      privacy: 'own',
      stages: [
        { id: 'requested', label: t('Chờ duyệt', 'To approve', '待批准'), sla_days: 1 },
        { id: 'approved', label: t('Đã duyệt', 'Approved', '已批准'), final: true },
        { id: 'rejected', label: t('Không duyệt', 'Declined', '未批准'), final: true },
        cancelled,
      ],
      fields: [
        { id: 'employee', label: t('Nhân viên', 'Employee', '员工'), type: 'person' },
        {
          id: 'kind',
          label: t('Loại nghỉ', 'Kind of leave', '请假类型'),
          type: 'select',
          options: [t('Phép năm', 'Annual leave', '年假'), t('Nghỉ ốm', 'Sick leave', '病假'), t('Việc riêng', 'Personal leave', '事假'), t('Thai sản', 'Maternity leave', '产假'), t('Nghỉ khác', 'Other leave', '其他假')],
        },
        { id: 'from', label: t('Từ ngày', 'From', '开始日期'), type: 'date' },
        { id: 'to', label: t('Đến ngày', 'To', '结束日期'), type: 'date' },
        { id: 'days', label: t('Số ngày làm việc', 'Working days', '工作日天数'), type: 'number' },
        { id: 'reason', label: t('Lý do', 'Reason', '原因'), type: 'text' },
        { id: 'proof', label: t('Giấy tờ', 'Document', '证明材料'), type: 'file' },
      ],
      roles: [hr],
      actions: [
        { id: 'approve', label: t('Duyệt', 'Approve', '批准'), from: ['requested'], to: 'approved', by: ['assignee', 'manager'], requires: ['kind', 'from', 'to', 'days'], not_own: 'employee' },
        { id: 'reject', label: t('Không duyệt', 'Decline', '不批准'), from: ['requested'], to: 'rejected', by: ['assignee', 'manager'], note: true, not_own: 'employee' },
        { id: 'cancel', label: t('Rút đơn', 'Withdraw', '撤回'), from: ['requested', 'approved'], to: 'cancelled', by: ['requester', 'manager'] },
      ],
      dashboard: { type: 'away', question: t('Bạn muốn nghỉ khi nào?', 'When do you want time off?', '想什么时候请假？'), example: { ...t('Thứ Hai tuần sau tôi xin nghỉ', 'I want to take next Monday off', '我下周一要请假'), fr: 'Je voudrais prendre lundi prochain', ja: '来週の月曜日に休みを取りたいです', ru: 'Хочу взять выходной в следующий понедельник' } },
      remind_days: [],
      records: {
        label: t('Số ngày phép', 'Leave balances', '年假余额'),
        title: 'name',
        key: ['code'],
        fields: [
          { id: 'code', label: t('Mã nhân viên', 'Employee code', '工号'), type: 'text' },
          { id: 'name', label: t('Họ tên', 'Name', '姓名'), type: 'text' },
          { id: 'email', label: t('Email', 'Email', '邮箱'), type: 'text' },
          { id: 'manager', label: t('Người duyệt', 'Approver', '审批主管'), type: 'person' },
          { id: 'year', label: t('Năm', 'Year', '年度'), type: 'number' },
          { id: 'entitlement', label: t('Phép năm được hưởng', 'Annual leave entitlement', '年假总天数'), type: 'number' },
          { id: 'used_before', label: t('Đã nghỉ trước khi dùng Ebox', 'Used before Ebox', '导入前已休天数'), type: 'number' },
        ],
        private: ['email', 'entitlement', 'used_before'],
      },
    },
  },
  {
    id: 'facilities',
    icon: 'facilities',
    name: t('Văn phòng & cơ sở', 'Offices & facilities', '办公空间与设施'),
    summary: t(
      'Thuê mặt bằng, sửa sang, chuyển văn phòng, bảo trì thiết bị: hạn nào cũng được nhắc trước.',
      'Leases, fit-outs, moves, and equipment upkeep: every date comes up before it is due.',
      '租赁、装修、搬迁、设备维保：每个日期到期前都会提醒。'
    ),
    goal: {
      vi: `Nơi làm việc luôn sử dụng được, hợp đồng thuê và bảo trì không trễ hạn.
- Mỗi việc là một công việc: loại, địa điểm, hạn, chi phí dự kiến.
- Đọc hợp đồng thuê, dịch vụ tòa nhà và bảo trì: đề xuất hồ sơ bằng propose_record với ngày hết hạn, ngày bảo trì kế tiếp, giá và điều khoản tăng giá, kèm trích dẫn.
- Việc lặp lại (kiểm tra hằng tuần, bảo trì hằng tháng) thì đề xuất bằng repeat_task.
- Kiểm tra thấy hỏng: nháp công việc sửa bằng draft_task, kèm ảnh. Mua sắm thì chuyển sang Mua hàng & chi phí.
- Hoàn thành phải có bằng chứng: ảnh hoặc biên bản nghiệm thu.`,
      en: `The workplace always works, and no lease or service date is missed.
- Each matter is a task: kind, place, deadline, expected cost.
- Read leases, building-service, and maintenance contracts: propose a record with propose_record holding the end date, next service, price, and price-increase terms, with citations.
- For work that repeats (weekly rounds, monthly service), propose it with repeat_task.
- When a round finds something broken, draft the repair with draft_task, with the photo. Purchases go to Purchasing & expenses.
- Finishing needs proof: a photo or the acceptance record.`,
      zh: `办公场所随时可用，租约和维保不误期。
- 每件事是一个任务：类型、地点、期限、预计费用。
- 阅读租赁、物业和维保合同：用 propose_record 建议档案，写明到期日、下次维保日期、价格和涨价条款，并注明出处。
- 会重复的事（每周巡检、每月维保）用 repeat_task 建议。
- 巡检发现损坏时，用 draft_task 起草维修任务并附照片。采购转到“采购与费用”。
- 办结要有凭证：照片或验收单。`,
    },
    spec: {
      title: t('Việc cơ sở', 'Facility work', '设施事务'),
      privacy: 'space',
      self_approve: true,
      stages: [
        { id: 'open', label: t('Mới', 'New', '新建'), sla_days: 2 },
        { id: 'doing', label: t('Đang làm', 'In progress', '进行中'), sla_days: 10 },
        done,
        cancelled,
      ],
      fields: [
        {
          id: 'kind',
          label: t('Loại việc', 'Kind', '类型'),
          type: 'select',
          options: [t('Thuê mặt bằng', 'Lease', '租赁'), t('Sửa sang / chuyển chỗ', 'Fit-out or move', '装修搬迁'), t('Tòa nhà', 'Building services', '物业对接'), t('Kiểm tra', 'Inspection', '巡检'), t('Bảo trì', 'Maintenance', '维保')],
        },
        { id: 'place', label: t('Địa điểm', 'Place', '地点'), type: 'text' },
        { id: 'cost', label: t('Chi phí dự kiến (VND)', 'Expected cost (VND)', '预计费用 (VND)'), type: 'number' },
        { id: 'proof', label: t('Bằng chứng', 'Proof', '完成凭证'), type: 'file' },
      ],
      roles: [],
      actions: [
        { id: 'start', label: t('Bắt đầu', 'Start', '开始'), from: ['open'], to: 'doing', by: ['assignee', 'manager'], requires: ['kind'] },
        { id: 'finish', label: t('Báo xong', 'Report done', '提交完成'), from: ['open', 'doing'], to: 'done', by: ['assignee', 'manager'], requires: ['proof'] },
        { id: 'cancel', label: cancel, from: ['open', 'doing'], to: 'cancelled', by: ['requester', 'manager'], note: true },
      ],
      dashboard: { type: 'dates', question: t('Hợp đồng thuê và bảo trì của bạn ở đâu?', 'Where are your lease and service contracts?', '把租赁和维保合同拖进来'), example: { ...t('Thang máy bảo trì lần tới khi nào?', 'When is the next lift service?', '电梯下次什么时候维保？'), fr: 'À quand le prochain entretien de l’ascenseur ?', ja: 'エレベーターの次の点検はいつですか？', ru: 'Когда следующее обслуживание лифта?' } },
      remind_days: [7, 1, 0],
      records: {
        label: t('Cơ sở & hợp đồng dịch vụ', 'Places & service contracts', '场所与维保合同'),
        title: 'name',
        key: ['name', 'place'],
        fields: [
          { id: 'name', label: t('Tên', 'Name', '名称'), type: 'text' },
          { id: 'place', label: t('Địa điểm', 'Place', '地点'), type: 'text' },
          { id: 'vendor', label: t('Đơn vị cung cấp', 'Provider', '服务商'), type: 'text' },
          { id: 'phone', label: t('Điện thoại', 'Phone', '电话'), type: 'text' },
          { id: 'cost', label: t('Chi phí tháng (VND)', 'Monthly cost (VND)', '月费用 (VND)'), type: 'number' },
          { id: 'next_service', label: t('Bảo trì kế tiếp', 'Next service', '下次维保'), type: 'date' },
          { id: 'end', label: t('Hết hạn', 'Ends', '到期日'), type: 'date' },
        ],
        track: [{ field: 'next_service', days: 7 }, { field: 'end', days: 90 }],
      },
    },
  },
  {
    id: 'assets',
    icon: 'assets',
    name: t('Quản lý tài sản', 'Asset management', '资产管理'),
    summary: t(
      'Mỗi tài sản có mã riêng, biết ai đang giữ và ở đâu; kiểm kê bằng cách chạm từng món.',
      'Every asset gets its own number, with who holds it and where; stock-take by tapping through the list.',
      '每件资产有自己的编号，知道谁在用、放在哪；盘点时逐件点一下就行。'
    ),
    goal: {
      vi: `Luôn biết công ty có gì, ai giữ, ở đâu, tình trạng ra sao.
- Mỗi tài sản là một hồ sơ; mã để trống thì hệ thống tự cấp. Danh sách có sẵn thì nhập từ Excel bằng import_records.
- Hóa đơn hoặc biên bản giao nhận: đề xuất hồ sơ bằng propose_record với tên, giá, ngày mua, hạn bảo hành, có trích dẫn.
- Nhập mới, cấp phát, thu hồi, kiểm kê, thanh lý, cấp vật tư tiêu hao: mỗi việc là một công việc, gắn với hồ sơ bằng link_record.
- Kiểm kê xong: nêu số có, số thiếu, số chưa kiểm; món thiếu thì nháp công việc cho người đang giữ.
- Thanh lý phải có quản lý duyệt. Không bao giờ tự đổi tình trạng tài sản.`,
      en: `Always know what the company has, who holds it, where it is, and its condition.
- Each asset is a record; leave the number empty and one is given. Import an existing list from Excel with import_records.
- From an invoice or handover paper, propose a record with propose_record: name, price, purchase date, warranty end, with citations.
- Adding, issuing, returning, stock-taking, writing off, and consumables are each a task, tied to the record with link_record.
- After a stock-take, say how many were found, missing, and not checked; draft a task to the holder for each missing one.
- Writing off needs a manager's approval. Never change an asset's condition yourself.`,
      zh: `随时清楚公司有什么、谁在用、在哪里、状态如何。
- 每件资产一份档案；编号留空时系统自动编号。已有清单用 import_records 从 Excel 导入。
- 看到发票或交接单时，用 propose_record 建议档案：名称、价格、购入日期、保修到期，并注明出处。
- 入库、领用、归还、盘点、报废、低值易耗品领用各是一个任务，用 link_record 关联档案。
- 盘点后说明找到几件、缺几件、没盘几件；每件缺失的起草任务给使用人。
- 报废需要管理员批准。绝不自己改资产状态。`,
    },
    spec: {
      title: t('Việc về tài sản', 'Asset work', '资产事务'),
      privacy: 'space',
      stages: [
        { id: 'requested', label: t('Chờ duyệt', 'To approve', '待审批'), sla_days: 2 },
        { id: 'doing', label: t('Đang thực hiện', 'In progress', '办理中'), sla_days: 3 },
        done,
        { id: 'rejected', label: t('Từ chối', 'Rejected', '已驳回'), final: true },
      ],
      fields: [
        {
          id: 'kind',
          label: t('Loại việc', 'Kind', '类型'),
          type: 'select',
          options: [t('Nhập mới', 'Add', '入库'), t('Cấp phát', 'Issue', '领用'), t('Thu hồi', 'Return', '归还'), t('Kiểm kê', 'Stock-take', '盘点'), t('Thanh lý', 'Write off', '报废'), t('Vật tư tiêu hao', 'Consumables', '低值易耗品')],
        },
        { id: 'item', label: t('Tài sản / vật tư', 'Item', '资产或物品'), type: 'text' },
        { id: 'quantity', label: t('Số lượng', 'Quantity', '数量'), type: 'number' },
        { id: 'proof', label: t('Biên bản / ảnh', 'Record or photo', '单据或照片'), type: 'file' },
      ],
      roles: [accounting],
      actions: [
        { id: 'approve', label: t('Duyệt', 'Approve', '批准'), from: ['requested'], to: 'doing', by: ['manager'], requires: ['kind', 'item'] },
        { id: 'finish', label: t('Xong', 'Done', '办完了'), from: ['doing'], to: 'done', by: ['assignee', 'manager', 'requester'] },
        { id: 'reject', label: t('Từ chối', 'Reject', '驳回'), from: ['requested', 'doing'], to: 'rejected', by: ['manager'], note: true },
      ],
      dashboard: { type: 'assets', question: t('Danh sách tài sản của bạn ở đâu?', 'Where is your asset list?', '把资产清单拖进来'), example: { ...t('Ai đang giữ máy in ở tầng 2?', 'Who holds the printer on floor 2?', '二楼的打印机谁在用？'), fr: 'Qui utilise l’imprimante du 2e étage ?', ja: '2階のプリンターは誰が使っていますか？', ru: 'За кем числится принтер на втором этаже?' } },
      remind_days: [1, 0],
      records: {
        label: t('Tài sản', 'Assets', '资产'),
        title: 'name',
        key: ['code'],
        number: { field: 'code', prefix: 'TS-' },
        fields: [
          { id: 'code', label: t('Mã tài sản', 'Asset number', '资产编号'), type: 'text' },
          { id: 'name', label: t('Tên', 'Name', '名称'), type: 'text' },
          { id: 'category', label: t('Nhóm', 'Category', '类别'), type: 'text' },
          { id: 'place', label: t('Nơi để', 'Place', '存放地点'), type: 'text' },
          { id: 'holder', label: t('Người giữ', 'Holder', '使用人'), type: 'text' },
          {
            id: 'condition',
            label: t('Tình trạng', 'Condition', '状态'),
            type: 'select',
            options: [t('Đang dùng', 'In use', '在用'), t('Trong kho', 'In storage', '闲置'), t('Đang sửa', 'Under repair', '维修中'), t('Thiếu', 'Missing', '缺失'), t('Đã thanh lý', 'Written off', '已报废')],
          },
          { id: 'price', label: t('Giá mua (VND)', 'Price (VND)', '购入价格 (VND)'), type: 'number' },
          { id: 'bought', label: t('Ngày mua', 'Bought on', '购入日期'), type: 'date' },
          { id: 'warranty', label: t('Hết bảo hành', 'Warranty ends', '保修到期'), type: 'date' },
          { id: 'checked', label: t('Kiểm kê gần nhất', 'Last checked', '最近盘点'), type: 'date' },
        ],
        track: [{ field: 'warranty', days: 30 }],
      },
    },
  },
  {
    id: 'visitors',
    icon: 'visitors',
    name: t('Tiếp khách', 'Visitors & reception', '来访与接待'),
    summary: t(
      'Đăng ký khách trước, bảo vệ biết ai đến, người tiếp được báo khi khách tới.',
      'Register guests ahead, the gate knows who is coming, and the host hears when they arrive.',
      '来访提前登记，门卫知道谁要来，客人到了会通知接待人。'
    ),
    goal: {
      vi: `Khách được đón đúng giờ, đúng người, đủ chuẩn bị.
- Mỗi lượt khách là một công việc: tên khách, công ty, ngày giờ, người tiếp, số người. Từ một câu nói hay email mời, đề xuất đủ các trường.
- Khách quan trọng: soạn kế hoạch tiếp đón bằng publish_artifact (lịch trình, phòng họp, xe, ăn trưa, quà) và nháp từng việc bằng draft_task.
- Khách vào xưởng: nhắc quy định an toàn và đồ bảo hộ theo tệp trong thư mục.
- Thông tin giấy tờ của khách là riêng tư. Khách đến và về do người ở cổng hoặc người tiếp xác nhận.`,
      en: `Guests are met on time, by the right person, with everything ready.
- Each visit is a task: guest, company, date and time, host, and number of people. Fill the fields from one sentence or the invitation.
- For an important guest, write the reception plan with publish_artifact (schedule, meeting room, car, lunch, gifts) and draft each job with draft_task.
- For visits to the workshop, remind of the safety rules and protective gear in the folder.
- Guests' ID details are private. The gate or the host confirms arrival and departure.`,
      zh: `客人按时有人接、接的人对、准备齐全。
- 每次来访是一个任务：客人、单位、日期时间、接待人、人数。根据一句话或邀请邮件把字段填好。
- 重要客人用 publish_artifact 写接待方案（行程、会议室、用车、午餐、礼品），并用 draft_task 起草每项准备工作。
- 客人要进车间时，按文件夹里的规定提醒安全须知和防护用品。
- 客人证件信息属于隐私。到达和离开由门卫或接待人确认。`,
    },
    spec: {
      title: t('Lượt khách', 'Visits', '来访'),
      privacy: 'space',
      self_approve: true,
      stages: [
        { id: 'expected', label: t('Sắp đến', 'Expected', '将到访') },
        { id: 'arrived', label: t('Đã đến', 'Arrived', '已到达') },
        { id: 'left', label: t('Đã về', 'Left', '已离开'), final: true },
        cancelled,
      ],
      fields: [
        { id: 'guest', label: t('Khách', 'Guest', '来访人'), type: 'text' },
        { id: 'company', label: t('Công ty', 'Company', '单位'), type: 'text' },
        { id: 'date', label: t('Ngày đến', 'Date', '到访日期'), type: 'date' },
        { id: 'time', label: t('Giờ', 'Time', '时间'), type: 'text' },
        { id: 'host', label: t('Người tiếp', 'Host', '接待人'), type: 'person' },
        { id: 'count', label: t('Số người', 'People', '人数'), type: 'number' },
        { id: 'purpose', label: t('Mục đích', 'Purpose', '来访目的'), type: 'text' },
      ],
      roles: [{ id: 'gate', label: t('Bảo vệ / lễ tân', 'Gate or reception', '门卫前台') }],
      actions: [
        { id: 'arrive', label: t('Khách đã đến', 'Guest arrived', '客人到了'), from: ['expected'], to: 'arrived', by: ['assignee', 'manager', 'requester', 'role:gate'], requires: ['guest'] },
        { id: 'leave', label: t('Khách đã về', 'Guest left', '客人离开'), from: ['arrived'], to: 'left', by: ['assignee', 'manager', 'requester', 'role:gate'] },
        { id: 'cancel', label: cancel, from: ['expected'], to: 'cancelled', by: ['requester', 'manager'] },
      ],
      dashboard: { type: 'dates', question: t('Ai sắp đến thăm?', 'Who is coming to visit?', '谁要来访？'), example: { ...t('Thứ Tư 9 giờ có ba khách từ Samsung', 'Three guests from Samsung come Wednesday at 9', '周三九点三星有三位客人来'), fr: 'Trois visiteurs de Samsung viennent mercredi à 9 h', ja: '水曜9時にサムスンから3名来社します', ru: 'В среду в 9 придут трое гостей из Samsung' } },
      remind_days: [1, 0],
      due_from: { field: 'date', days: 0 },
    },
  },
  {
    id: 'policies',
    icon: 'policies',
    name: t('Quy chế & quy trình', 'Policies & procedures', '制度与流程'),
    summary: t(
      'Soạn quy chế, công văn đến đi, mượn con dấu và giấy phép: bản nào đang có hiệu lực luôn rõ.',
      'Draft rules, register letters in and out, lend seals and permits: the version in force is always clear.',
      '制度起草、公文收发、印章证照借用：现行版本一目了然。'
    ),
    goal: {
      vi: `Quy định rõ ràng, có hiệu lực, dễ tìm; con dấu và công văn luôn có dấu vết.
- Mỗi việc là một công việc có Loại: quy chế, công văn, con dấu/giấy phép, quy tắc ứng xử.
- Soạn quy chế từ quy định hiện có và luật (labor_law_search), có trích dẫn; nêu chỗ khác bản cũ. Lưu bản nháp vào thư mục, đính kèm vào trường Văn bản.
- Bản mới thay bản cũ: đề xuất bằng propose_supersede kèm ngày hiệu lực.
- Mượn con dấu, giấy phép gốc: ghi ai mượn, làm gì, ngày trả; quá hạn thì nhắc.
- Công văn: ghi số, nơi gửi hoặc nhận, hạn trả lời. Ban hành là việc của người, không phải của bạn.`,
      en: `Rules that are clear, in force, and easy to find; seals and letters that always leave a trace.
- Each matter is a task with a Kind: policy, letter, seal or permit, code of conduct.
- Draft policies from the current rules and the law (labor_law_search), with citations; say what differs from the old version. Save the draft in the folder and attach it to the Document field.
- When a new version replaces an old one, propose it with propose_supersede and its effective date.
- Lending a seal or an original permit: record who, what for, and the return date; chase late ones.
- Letters: record the number, the sender or receiver, and the reply date. People issue documents; you never do.`,
      zh: `制度清楚、有效、找得到；印章和公文处处留痕。
- 每件事是一个带类型的任务：制度、公文、印章证照、行为规范。
- 起草制度时依据现行规定和法律（labor_law_search），注明出处，并说明和旧版有何不同。草稿存进文件夹，放进“文件”字段。
- 新版取代旧版时，用 propose_supersede 建议并写明生效日期。
- 借用印章或证照原件：记录谁借、做什么用、何时归还；逾期提醒。
- 公文：记录文号、来文或发文单位、答复期限。发布由人来做，你绝不自行发布。`,
    },
    spec: {
      title: t('Văn bản & con dấu', 'Documents & seals', '文件与印章'),
      privacy: 'space',
      stages: [
        { id: 'drafting', label: t('Đang soạn', 'Drafting', '起草中'), sla_days: 5 },
        { id: 'review', label: t('Chờ duyệt', 'To approve', '待审批'), sla_days: 3 },
        { id: 'lent', label: t('Đang cho mượn', 'On loan', '借出中') },
        { id: 'issued', label: t('Đã ban hành', 'Issued', '已发布'), final: true },
        { id: 'returned', label: t('Đã trả / lưu', 'Returned or filed', '已归还或归档'), final: true },
        cancelled,
      ],
      fields: [
        {
          id: 'kind',
          label: t('Loại', 'Kind', '类型'),
          type: 'select',
          options: [t('Quy chế', 'Policy', '制度'), t('Công văn đến', 'Letter in', '来文'), t('Công văn đi', 'Letter out', '发文'), t('Con dấu / giấy phép', 'Seal or permit', '印章证照'), t('Quy tắc ứng xử', 'Code of conduct', '行为规范')],
        },
        { id: 'number', label: t('Số văn bản', 'Document no.', '文号'), type: 'text' },
        { id: 'party', label: t('Nơi gửi / nhận', 'Sender or receiver', '来往单位'), type: 'text' },
        { id: 'document', label: t('Văn bản', 'Document', '文件'), type: 'file' },
        { id: 'effective', label: t('Ngày hiệu lực', 'In force from', '生效日期'), type: 'date' },
        { id: 'return_by', label: t('Ngày trả / hạn trả lời', 'Return or reply by', '归还或答复期限'), type: 'date' },
      ],
      roles: [director, { id: 'legal', label: t('Pháp chế', 'Legal', '法务') }],
      actions: [
        { id: 'submit', label: t('Trình duyệt', 'Send for approval', '提交审批'), from: ['drafting'], to: 'review', by: ['assignee', 'manager', 'requester'], requires: ['kind'] },
        {
          id: 'issue',
          label: t('Duyệt và ban hành', 'Approve and issue', '批准发布'),
          from: ['review'],
          to: 'issued',
          by: ['manager', 'role:director'],
          requires: ['document'],
          if: { field: 'kind', op: 'not_in', values: [t('Con dấu / giấy phép', 'Seal or permit', '印章证照')] },
        },
        {
          id: 'lend',
          label: t('Đồng ý cho mượn', 'Lend it', '同意借出'),
          from: ['review'],
          to: 'lent',
          by: ['manager', 'role:director'],
          requires: ['return_by'],
          if: { field: 'kind', op: 'in', values: [t('Con dấu / giấy phép', 'Seal or permit', '印章证照')] },
        },
        { id: 'return', label: t('Đã trả', 'Returned', '已归还'), from: ['lent'], to: 'returned', by: ['manager', 'assignee'] },
        { id: 'file', label: t('Lưu hồ sơ', 'File it', '归档'), from: ['drafting', 'review'], to: 'returned', by: ['manager', 'assignee'], requires: ['document'] },
        { id: 'back', label: t('Trả lại sửa', 'Send back', '退回修改'), from: ['review'], to: 'drafting', by: ['manager', 'role:director', 'role:legal'], note: true },
        { id: 'cancel', label: cancel, from: ['drafting', 'review'], to: 'cancelled', by: ['requester', 'manager'], note: true },
      ],
      dashboard: { type: 'results', field: 'document', question: t('Cần quy định hay văn bản gì?', 'Which rule or document do you need?', '需要什么制度或文件？'), example: { ...t('Soạn quy định sử dụng xe công ty', 'Draft a policy for using company cars', '起草一份公司用车规定'), fr: 'Rédiger un règlement pour les véhicules de société', ja: '社用車の利用規程を作成して', ru: 'Составить правила использования служебных машин' } },
      remind_days: [2, 0],
      due_from: { field: 'return_by', days: 0 },
    },
  },
  {
    id: 'safety',
    icon: 'safety',
    name: t('Hậu cần & an toàn', 'Logistics & safety', '后勤与安全'),
    summary: t(
      'Nhà ăn, ký túc xá, xe, phòng cháy, tuần tra: việc định kỳ tự đến đúng người, trễ thì nhắc.',
      'Canteen, dormitory, vehicles, fire safety, patrols: routine checks reach the right person by themselves.',
      '食堂、宿舍、车辆、消防、巡查：定期检查自动派到负责人，逾期提醒。'
    ),
    goal: {
      vi: `Không bỏ sót lần kiểm tra nào, sự cố được xử lý ngay và có bằng chứng.
- Việc định kỳ (kiểm tra bình chữa cháy hằng tháng, vệ sinh nhà ăn hằng tuần, đăng kiểm xe): đề xuất lịch bằng repeat_task; người quản lý xác nhận.
- Mỗi lần kiểm tra là một công việc; danh mục kiểm tra lấy từ quy định trong thư mục hoặc luật (labor_law_search) kèm trích dẫn, không tự nghĩ ra tiêu chuẩn.
- Phát hiện nguy hiểm: ghi vị trí, mức độ, ảnh; nháp công việc khắc phục có hạn. Nguy hiểm ngay lập tức thì nói phải báo người phụ trách hoặc gọi 114/115 trước.
- Xe, thiết bị chữa cháy, phòng ký túc xá là hồ sơ; theo dõi ngày hết hạn.
- Kế hoạch ứng phó khẩn cấp: soạn bằng publish_artifact từ tài liệu của công ty.`,
      en: `No check is missed, and every problem is handled at once with proof.
- For routine work (monthly extinguisher checks, weekly canteen hygiene, vehicle inspection), propose the schedule with repeat_task; a manager confirms it.
- Each check is a task; take its checklist from the rules in the folder or the law (labor_law_search) with citations, never invent a standard.
- When a hazard is found, record the place, the severity, and a photo, and draft the fix with a deadline. For immediate danger, say to tell the person in charge or call 114/115 first.
- Vehicles, fire equipment, and dormitory rooms are records; track their expiry dates.
- Write emergency plans with publish_artifact from the company's own material.`,
      zh: `不漏一次检查，发现问题立刻处理并留凭证。
- 定期的事（每月灭火器检查、每周食堂卫生、车辆年检）用 repeat_task 建议周期，由管理员确认。
- 每次检查是一个任务；检查清单取自文件夹里的规定或法律（labor_law_search）并注明出处，绝不自己编标准。
- 发现隐患时记录位置、程度和照片，并起草有期限的整改任务。有紧急危险时，先说要通知负责人或拨打 114/115。
- 车辆、消防设备、宿舍房间都是档案；跟踪到期日。
- 应急预案根据公司自己的资料用 publish_artifact 编写。`,
    },
    spec: {
      title: t('Kiểm tra & sự cố', 'Checks & incidents', '检查与事件'),
      privacy: 'space',
      self_approve: true,
      stages: [
        { id: 'open', label: t('Cần làm', 'To do', '待办'), sla_days: 2 },
        { id: 'fixing', label: t('Đang khắc phục', 'Fixing', '整改中'), sla_days: 3 },
        done,
        cancelled,
      ],
      fields: [
        {
          id: 'kind',
          label: t('Lĩnh vực', 'Area', '类别'),
          type: 'select',
          options: [t('Phòng cháy', 'Fire safety', '消防'), t('Tuần tra an toàn', 'Safety patrol', '安全巡查'), t('Xe', 'Vehicles', '车辆'), t('Nhà ăn', 'Canteen', '食堂'), t('Ký túc xá', 'Dormitory', '宿舍'), t('Ứng phó khẩn cấp', 'Emergency plan', '应急预案')],
        },
        { id: 'place', label: t('Địa điểm', 'Place', '地点'), type: 'text' },
        { id: 'risk', label: t('Mức nguy hiểm', 'Risk level', '隐患程度'), type: 'select', options: [t('Không có', 'None', '无隐患'), t('Thấp', 'Low', '低'), t('Cao', 'High', '高')] },
        { id: 'proof', label: t('Ảnh / biên bản', 'Photo or record', '照片或记录'), type: 'file' },
      ],
      roles: [{ id: 'safety', label: t('An toàn', 'Safety officer', '安全员') }],
      actions: [
        { id: 'pass', label: t('Đã kiểm tra, đạt', 'Checked, all good', '检查合格'), from: ['open', 'fixing'], to: 'done', by: ['assignee', 'manager', 'role:safety'], requires: ['proof'] },
        { id: 'fix', label: t('Cần khắc phục', 'Needs fixing', '需要整改'), from: ['open'], to: 'fixing', by: ['assignee', 'manager', 'role:safety'], requires: ['place', 'risk'], note: true },
        { id: 'cancel', label: cancel, from: ['open', 'fixing'], to: 'cancelled', by: ['manager'], note: true },
      ],
      dashboard: { type: 'dates', question: t('Cần kiểm tra định kỳ việc gì?', 'What needs checking regularly?', '哪些需要定期检查？'), example: { ...t('Mỗi tháng kiểm tra bình chữa cháy một lần', 'Check the fire extinguishers every month', '每个月检查一次灭火器'), fr: 'Vérifier les extincteurs chaque mois', ja: '毎月消火器を点検する', ru: 'Проверять огнетушители каждый месяц' } },
      remind_days: [1, 0],
      records: {
        label: t('Xe, thiết bị & phòng', 'Vehicles, equipment & rooms', '车辆、设备与房间'),
        title: 'name',
        key: ['code'],
        fields: [
          { id: 'code', label: t('Biển số / mã', 'Plate or code', '车牌或编号'), type: 'text' },
          { id: 'name', label: t('Tên', 'Name', '名称'), type: 'text' },
          { id: 'place', label: t('Địa điểm', 'Place', '地点'), type: 'text' },
          { id: 'keeper', label: t('Người phụ trách', 'In charge', '负责人'), type: 'text' },
          { id: 'inspection', label: t('Hạn kiểm định', 'Inspection due', '检验到期'), type: 'date' },
          { id: 'insurance', label: t('Hết bảo hiểm', 'Insurance ends', '保险到期'), type: 'date' },
        ],
        track: [{ field: 'inspection', days: 30 }, { field: 'insurance', days: 30 }],
      },
    },
  },
  {
    id: 'culture',
    icon: 'culture',
    name: t('Văn hóa & chăm sóc nhân viên', 'Culture & employee care', '文化与员工服务'),
    summary: t(
      'Sự kiện, truyền thông, sinh nhật và phúc lợi: Ebox lên kế hoạch sẵn, bạn chọn và duyệt.',
      'Events, company news, birthdays, and benefits: Ebox prepares the plan, you choose and approve.',
      '活动、宣传、生日和福利关怀：Ebox 先把方案备好，你来选和批准。'
    ),
    goal: {
      vi: `Nhân viên thấy được quan tâm, sự kiện diễn ra suôn sẻ trong ngân sách.
- Mỗi sự kiện, bài truyền thông hay hoạt động chăm sóc là một công việc: mục đích, ngày, số người, ngân sách.
- Lên kế hoạch bằng publish_artifact với 2–3 phương án: lịch trình, địa điểm, chi phí từng mục, việc cần làm. Chi phí ước tính phải ghi là ước tính.
- Sau khi chọn: nháp từng việc bằng draft_task; hình ảnh dùng generate_image theo nhận diện công ty; mua sắm chuyển sang Mua hàng & chi phí.
- Chú ý ngày lễ và khác biệt văn hóa Việt Nam, Trung Quốc. Không công khai ngày sinh hay chuyện riêng của ai khi họ chưa đồng ý.
- Khảo sát ý kiến: chỉ báo kết quả gộp.`,
      en: `Employees feel cared for, and events run smoothly within budget.
- Each event, news piece, or act of care is a task: purpose, date, people, budget.
- Plan with publish_artifact, with 2–3 options: schedule, place, cost by item, and jobs to do. Mark estimated costs as estimates.
- Once chosen, draft each job with draft_task; make pictures with generate_image on the company's brand; purchases go to Purchasing & expenses.
- Mind holidays and the differences between Vietnamese and Chinese culture. Never publish someone's birthday or private matters without their consent.
- For surveys, report only combined results.`,
      zh: `让员工感到被关心，活动在预算内顺利办好。
- 每场活动、每篇宣传、每次关怀是一个任务：目的、日期、人数、预算。
- 用 publish_artifact 给出 2–3 个方案：流程、场地、分项费用、要做的事。估算的费用要标明是估算。
- 选定后用 draft_task 起草每项工作；图片用 generate_image 按公司形象制作；采购转到“采购与费用”。
- 注意节日，以及越南和中国文化的差异。未经本人同意，不公开任何人的生日或私事。
- 做意见调查时只报告汇总结果。`,
    },
    spec: {
      title: t('Hoạt động', 'Activities', '活动'),
      privacy: 'space',
      stages: [
        { id: 'idea', label: t('Ý tưởng', 'Idea', '构思'), sla_days: 5 },
        { id: 'approval', label: t('Chờ duyệt', 'To approve', '待审批'), sla_days: 3 },
        { id: 'preparing', label: t('Đang chuẩn bị', 'Preparing', '筹备中') },
        done,
        cancelled,
      ],
      fields: [
        {
          id: 'kind',
          label: t('Loại', 'Kind', '类型'),
          type: 'select',
          options: [t('Sự kiện', 'Event', '活动'), t('Truyền thông', 'Company news', '宣传'), t('Chăm sóc nhân viên', 'Employee care', '员工关怀'), t('Phúc lợi', 'Benefits', '福利')],
        },
        { id: 'date', label: t('Ngày diễn ra', 'Date', '日期'), type: 'date' },
        { id: 'people', label: t('Số người', 'People', '人数'), type: 'number' },
        { id: 'amount', label: t('Ngân sách (VND)', 'Budget (VND)', '预算 (VND)'), type: 'number' },
        { id: 'plan', label: t('Kế hoạch', 'Plan', '方案'), type: 'file' },
      ],
      roles: [director],
      actions: [
        { id: 'submit', label: t('Trình duyệt', 'Send for approval', '提交审批'), from: ['idea'], to: 'approval', by: ['assignee', 'manager', 'requester'], requires: ['kind', 'amount'] },
        { id: 'approve', label: t('Duyệt', 'Approve', '批准'), from: ['approval'], to: 'preparing', by: ['manager', 'role:director'] },
        { id: 'back', label: t('Sửa lại', 'Revise', '修改'), from: ['approval'], to: 'idea', by: ['manager', 'role:director'], note: true },
        { id: 'finish', label: t('Đã diễn ra', 'It took place', '已举办'), from: ['preparing'], to: 'done', by: ['assignee', 'manager', 'requester'] },
        { id: 'cancel', label: cancel, from: ['idea', 'approval', 'preparing'], to: 'cancelled', by: ['requester', 'manager'], note: true },
      ],
      dashboard: { type: 'dates', question: t('Muốn tổ chức hoạt động gì?', 'What would you like to organise?', '想办什么活动？'), example: { ...t('Lên kế hoạch tiệc tất niên cho 120 người', 'Plan a year-end party for 120 people', '策划 120 人的年会'), fr: 'Organiser une fête de fin d’année pour 120 personnes', ja: '120人の忘年会を企画して', ru: 'Спланировать новогодний вечер на 120 человек' } },
      remind_days: [14, 3, 0],
      due_from: { field: 'date', days: 0 },
    },
  },
  {
    id: 'costs',
    icon: 'costs',
    name: t('Ngân sách & chi phí', 'Budget & costs', '费用与成本'),
    summary: t(
      'Ngân sách so với thực chi theo từng mục, chỗ nào vượt hiện ngay, kèm cách tiết kiệm. Hoàn ứng làm ở phòng Hoàn ứng.',
      'Budget against actual by item, overruns shown at once, with ways to save. Claims have their own desk.',
      '各项预算和实际支出对比，超支一眼看到，并给出降本建议。报销在“报销”业务台办理。'
    ),
    goal: {
      vi: `Biết tiền hành chính đi đâu, chỗ nào vượt, tiết kiệm được ở đâu.
- Phòng này chỉ lập ngân sách và phân tích. Mua hàng thì chỉ sang Mua hàng & chi phí; hoàn ứng thì dùng request_expense.
- Mỗi hồ sơ là một dòng ngân sách: kỳ (YYYY-MM), bộ phận, khoản mục, ngân sách, thực chi. Bảng có sẵn thì nhập từ Excel bằng import_records.
- Mỗi kỳ lập ngân sách hoặc phân tích là một công việc. Con số nào cũng lấy từ hồ sơ hoặc tệp và có trích dẫn; không có thì nói thiếu.
- Vượt ngân sách: nêu khoản nào, bao nhiêu, vì sao theo chứng từ; đề xuất tối đa ba cách giảm kèm số tiền ước tính và rủi ro.
- Kết quả bằng publish_artifact, có biểu đồ; đính kèm vào trường Báo cáo.`,
      en: `Know where administrative money goes, what runs over, and where to save.
- This desk only budgets and analyses. For purchases, point to Purchasing & expenses; for claims use request_expense.
- Each record is one budget line: period (YYYY-MM), department, item, budget, actual. Import an existing sheet from Excel with import_records.
- Each budget round or analysis is a task. Every number comes from the records or a file, with citations; when it is missing, say so.
- For an overrun, say which item, how much, and why by the documents; suggest at most three ways to cut, with estimated savings and risks.
- Give the result with publish_artifact, with a chart; attach it to the Report field.`,
      zh: `清楚行政的钱花在哪、哪里超了、哪里能省。
- 这里只做预算和分析。采购引导到“采购与费用”；报销用 request_expense。
- 每份档案是一行预算：期间（YYYY-MM）、部门、科目、预算、实际。已有表格用 import_records 从 Excel 导入。
- 每轮预算编制或成本分析是一个任务。每个数字都来自档案或文件并注明出处；没有就说缺。
- 超支时说明哪一项、超多少、按单据看原因是什么；最多提三条降本办法，附预计节省金额和风险。
- 结果用 publish_artifact 发布并带图表，放进“报告”字段。`,
    },
    spec: {
      title: t('Ngân sách & phân tích', 'Budgets & analyses', '预算与分析'),
      privacy: 'own',
      self_approve: true,
      stages: [
        { id: 'preparing', label: t('Đang lập', 'Preparing', '编制中'), sla_days: 5 },
        { id: 'review', label: t('Chờ duyệt', 'To approve', '待审批'), sla_days: 3 },
        { id: 'approved', label: t('Đã duyệt', 'Approved', '已批准'), final: true },
        cancelled,
      ],
      fields: [
        { id: 'kind', label: t('Loại', 'Kind', '类型'), type: 'select', options: [t('Lập ngân sách', 'Budget', '预算编制'), t('Phân tích chi phí', 'Cost analysis', '成本分析'), t('Tiết kiệm', 'Savings', '降本增效')] },
        { id: 'period', label: t('Kỳ', 'Period', '期间'), type: 'text' },
        { id: 'amount', label: t('Số tiền (VND)', 'Amount (VND)', '金额 (VND)'), type: 'number' },
        { id: 'report', label: t('Báo cáo', 'Report', '报告'), type: 'file' },
      ],
      roles: [accounting, director],
      actions: [
        { id: 'submit', label: t('Trình duyệt', 'Send for approval', '提交审批'), from: ['preparing'], to: 'review', by: ['assignee', 'manager', 'role:accounting'], requires: ['kind', 'report'] },
        { id: 'approve', label: t('Duyệt', 'Approve', '批准'), from: ['review'], to: 'approved', by: ['manager', 'role:director'] },
        { id: 'back', label: t('Trả lại', 'Send back', '退回'), from: ['review'], to: 'preparing', by: ['manager', 'role:director'], note: true },
        { id: 'cancel', label: cancel, from: ['preparing', 'review'], to: 'cancelled', by: ['manager'], note: true },
      ],
      dashboard: { type: 'budget', question: t('Bảng ngân sách của bạn ở đâu?', 'Where is your budget sheet?', '把预算表拖进来'), example: { ...t('Tháng này khoản nào vượt ngân sách?', 'What is over budget this month?', '这个月哪些超预算了？'), fr: 'Quels postes dépassent le budget ce mois-ci ?', ja: '今月予算を超えた項目は？', ru: 'Что вышло за бюджет в этом месяце?' } },
      remind_days: [2, 0],
      records: {
        label: t('Dòng ngân sách', 'Budget lines', '预算明细'),
        title: 'item',
        key: ['period', 'department', 'item'],
        fields: [
          { id: 'item', label: t('Khoản mục', 'Item', '科目'), type: 'text' },
          { id: 'department', label: t('Bộ phận', 'Department', '部门'), type: 'text' },
          { id: 'period', label: t('Kỳ', 'Period', '期间'), type: 'text' },
          { id: 'budget', label: t('Ngân sách (VND)', 'Budget (VND)', '预算 (VND)'), type: 'number' },
          { id: 'actual', label: t('Thực chi (VND)', 'Actual (VND)', '实际支出 (VND)'), type: 'number' },
        ],
      },
    },
  },
  {
    id: 'expenses',
    icon: 'expenses',
    name: t('Hoàn ứng', 'Expense claims', '报销'),
    summary: t(
      'Chụp hóa đơn, nói một câu là xong: số tiền, ngày, loại chi được đọc sẵn và gửi thẳng cho người duyệt.',
      'Photograph the invoice and say one sentence: the amount, date, and kind are read for you and go straight to the approver.',
      '拍张发票、说一句话就行：金额、日期、类别自动读出，直接送审。'
    ),
    goal: {
      vi: `Hoàn ứng nhanh, đúng số tiền, đủ hóa đơn.
- Có hóa đơn hoặc ai đó nói đã chi tiền thì dùng request_expense. Đọc số tiền, ngày và người bán từ hóa đơn; chỉ hỏi điều còn thiếu, mỗi lần một câu.
- Một hóa đơn là một đề nghị. Nhiều hóa đơn thì gửi từng cái và nói tổng số tiền.
- Số tiền là số phải trả trên hóa đơn, tính bằng đồng. Ngoại tệ thì hỏi số đã quy đổi, không tự đoán tỷ giá.
- Quy định về mức chi lấy từ thư mục, có trích dẫn. Chỉ người có quyền mới duyệt và chi.`,
      en: `Claims paid back fast, for the right amount, with an invoice.
- When there is an invoice or someone says they spent money, use request_expense. Read the amount, date, and seller from the invoice; ask only for what is missing, one question at a time.
- One invoice is one claim. For several, file each and say the total.
- The amount is the total to pay on the invoice, in VND. For another currency ask for the converted amount; never guess a rate.
- Take spending rules from the folder, with citations. Only those entitled approve and pay.`,
      zh: `报销要快，金额要对，发票要齐。
- 看到发票，或有人说自己垫了钱，就用 request_expense。金额、日期、商家从发票上读；只追问缺的，一次问一个。
- 一张发票一笔报销。多张就逐张提交，并说出合计。
- 金额取发票的应付总额，单位越南盾。外币要问折算后的金额，绝不自己猜汇率。
- 费用标准以文件夹里的规定为准并注明出处。只有有权限的人才能批准和付款。`,
    },
    spec: {
      title: t('Đề nghị hoàn ứng', 'Expense claims', '报销申请'),
      privacy: 'own',
      stages: [
        { id: 'requested', label: t('Chờ duyệt', 'To approve', '待审批'), sla_days: 2 },
        { id: 'approved', label: t('Chờ chi', 'To pay', '待付款'), sla_days: 5 },
        { id: 'paid', label: t('Đã chi', 'Paid', '已付款'), final: true },
        { id: 'rejected', label: t('Từ chối', 'Rejected', '已驳回'), final: true },
        cancelled,
      ],
      fields: [
        { id: 'kind', label: t('Loại chi', 'Kind', '类别'), type: 'select', options: [t('Công tác', 'Travel', '差旅'), t('Đi lại', 'Transport', '交通'), t('Ăn uống, tiếp khách', 'Meals & hosting', '餐饮招待'), t('Văn phòng phẩm', 'Supplies', '办公用品'), other] },
        { id: 'amount', label: t('Số tiền (VND)', 'Amount (VND)', '金额 (VND)'), type: 'number' },
        { id: 'date', label: t('Ngày chi', 'Spent on', '消费日期'), type: 'date' },
        { id: 'seller', label: t('Người bán', 'Seller', '商家'), type: 'text' },
        { id: 'invoice', label: t('Hóa đơn', 'Invoice', '发票'), type: 'file' },
        { id: 'payment', label: t('Chứng từ chi', 'Payment proof', '付款凭证'), type: 'file' },
      ],
      roles: [director, accounting],
      actions: [
        { id: 'approve', label: t('Duyệt', 'Approve', '批准'), from: ['requested'], to: 'approved', by: ['manager'], if: { field: 'amount', op: 'lte', value: 20_000_000 }, requires: ['kind', 'amount', 'date', 'invoice'] },
        { id: 'approve_large', label: t('Giám đốc duyệt', 'Director approves', '总监批准'), from: ['requested'], to: 'approved', by: ['role:director'], if: { field: 'amount', op: 'gt', value: 20_000_000 }, requires: ['kind', 'amount', 'date', 'invoice'] },
        { id: 'pay', label: t('Đã chi', 'Mark paid', '确认付款'), from: ['approved'], to: 'paid', by: ['role:accounting'] },
        { id: 'reject', label: t('Từ chối', 'Reject', '驳回'), from: ['requested', 'approved'], to: 'rejected', by: ['manager', 'role:director'], note: true },
        { id: 'cancel', label: t('Rút đơn', 'Withdraw', '撤回'), from: ['requested'], to: 'cancelled', by: ['requester'] },
      ],
      dashboard: { type: 'money', field: 'amount', question: t('Bạn vừa chi khoản gì?', 'What did you pay for?', '垫了什么钱？'), example: { ...t('Đây là hóa đơn taxi hôm qua của tôi', 'Here is my taxi receipt from yesterday', '这是我昨天的打车发票'), fr: 'Voici mon reçu de taxi d’hier', ja: '昨日のタクシーの領収書です', ru: 'Вот мой вчерашний чек за такси' } },
      remind_days: [],
      dedupe: ['requester', 'amount', 'date'],
    },
  },
  {
    id: 'vehicles',
    icon: 'vehicles',
    name: t('Đặt xe', 'Cars', '用车'),
    summary: t(
      'Nói đi đâu, khi nào, mấy người: yêu cầu đến thẳng bộ phận hành chính, xe nào đi đâu ai cũng thấy.',
      'Say where, when, and how many: the request goes straight to the office team, and everyone sees which car goes where.',
      '说清去哪、几点、几个人，直接送到行政；哪辆车去哪大家都看得到。'
    ),
    goal: {
      vi: `Ai cần xe cũng có xe đúng giờ, không trùng lịch.
- Ai đó cần xe thì dùng request_vehicle. Đổi "sáng thứ Tư" thành ngày và giờ cụ thể; chỉ hỏi điều còn thiếu: đi đâu, khi nào, mấy người.
- Trước khi gửi, xem list_tasks: có chuyến cùng ngày cùng hướng thì gợi ý đi chung.
- Bộ phận hành chính xếp xe và tài xế. Không nói đã có xe khi sổ theo dõi chưa ghi.`,
      en: `Everyone who needs a car gets one on time, with no clashes.
- When someone needs a car, use request_vehicle. Turn "Wednesday morning" into a date and time; ask only for what is missing: where, when, and how many people.
- Before filing, look at list_tasks: when a trip goes the same way that day, suggest sharing it.
- The office team assigns the car and driver. Never say a car is booked before the tracker records it.`,
      zh: `谁要用车都能准时有车，不撞车。
- 有人要用车就用 request_vehicle。把“周三上午”换算成具体日期和时间；只追问缺的：去哪、几点、几个人。
- 提交前先看 list_tasks：当天有同方向的车就建议拼车。
- 派车和司机由行政安排。台账没有记录之前，绝不说车已订好。`,
    },
    spec: {
      title: t('Yêu cầu xe', 'Car requests', '用车申请'),
      privacy: 'space',
      stages: [
        { id: 'requested', label: t('Chờ xếp xe', 'To arrange', '待安排'), sla_days: 1 },
        { id: 'booked', label: t('Đã xếp xe', 'Booked', '已安排') },
        { id: 'done', label: t('Đã đi', 'Trip done', '已出车'), final: true },
        { id: 'rejected', label: t('Không có xe', 'No car', '无法安排'), final: true },
        cancelled,
      ],
      fields: [
        { id: 'to', label: t('Đi đâu', 'Where to', '目的地'), type: 'text' },
        { id: 'date', label: t('Ngày đi', 'Date', '用车日期'), type: 'date' },
        { id: 'time', label: t('Giờ đi', 'Time', '出发时间'), type: 'text' },
        { id: 'people', label: t('Số người', 'People', '人数'), type: 'number' },
        { id: 'purpose', label: t('Mục đích', 'Purpose', '事由'), type: 'text' },
        { id: 'car', label: t('Xe và tài xế', 'Car and driver', '车辆和司机'), type: 'text' },
      ],
      roles: [{ id: 'admin_office', label: t('Hành chính', 'Office admin', '行政') }],
      actions: [
        { id: 'book', label: t('Đã xếp xe', 'Book it', '安排好了'), from: ['requested'], to: 'booked', by: ['assignee', 'manager', 'role:admin_office'], requires: ['to', 'date', 'time', 'people'] },
        { id: 'finish', label: t('Đã đi xong', 'Trip done', '用车结束'), from: ['booked'], to: 'done', by: ['requester', 'assignee', 'manager', 'role:admin_office'] },
        { id: 'reject', label: t('Không xếp được', 'Cannot arrange', '安排不了'), from: ['requested'], to: 'rejected', by: ['assignee', 'manager', 'role:admin_office'], note: true },
        { id: 'cancel', label: t('Rút yêu cầu', 'Withdraw', '撤回'), from: ['requested', 'booked'], to: 'cancelled', by: ['requester', 'manager'] },
      ],
      dashboard: { type: 'dates', question: t('Bạn cần xe đi đâu?', 'Where do you need a car to?', '要去哪里？'), example: { ...t('Sáng thứ Tư đi nhà máy Bắc Ninh, 3 người', 'Wednesday morning to the Bac Ninh plant, 3 people', '周三上午去北宁工厂，3 个人'), fr: 'Mercredi matin à l’usine de Bac Ninh, 3 personnes', ja: '水曜の午前にバクニン工場へ、3名', ru: 'В среду утром на завод в Бакнине, 3 человека' } },
      remind_days: [1, 0],
      due_from: { field: 'date', days: 0 },
    },
  },
  {
    id: 'production',
    icon: 'production',
    name: t('Kế hoạch & vật tư', 'Planning & materials', '计划与物料'),
    summary: t(
      'Biết ngay đơn nào sẽ trễ, thiếu vật tư gì và có nhận thêm đơn gấp được không. Đọc từ Excel, Kingdee hoặc Yonyou U8.',
      'See at once which order will be late, what is short, and whether a rush order fits. Reads Excel, Kingdee, or Yonyou U8.',
      '一眼看到哪单会晚、缺什么料、能不能插单。数据来自 Excel、金蝶或用友 U8。'
    ),
    goal: {
      vi: `Giao đúng hẹn: biết sớm đơn nào trễ, vì sao, và làm gì.
- Ngày giao, thiếu hụt và số lượng mua do chương trình tính. Luôn lấy bằng production_plan; không tự nhẩm và không đoán ngày.
- Hỏi nhận đơn gấp thì dùng try_rush_order. Nói rõ đơn nào bị ảnh hưởng, cần mua thêm gì; người lập kế hoạch bấm nhận trên trang.
- Có tệp đơn hàng, định mức, tồn kho hoặc hàng đang về trong thư mục thì đọc bằng import_production_lists.
- Còn câu hỏi chưa trả lời thì hỏi từng câu, và nói rõ kế hoạch chưa biết điều gì.
- Khi khuyên, nêu kết quả đã tính, lần trước bên đó có đồng ý không, và điều chưa biết. Quyết định thuộc về người.
- Sự cố ở xưởng (máy hỏng, thiếu người, lỗi hàng) là một công việc: xảy ra ở đâu, ảnh hưởng đơn nào, ai xử lý.`,
      en: `Deliver on time: know early which order is late, why, and what to do.
- Dates, shortages, and quantities to buy are calculated. Always take them from production_plan; never work them out in your head or guess a date.
- For a rush order use try_rush_order. Say which orders it affects and what more must be bought; a planner takes it on the page.
- When the folder holds a sheet of orders, parts, stock, or purchases, read it with import_production_lists.
- Ask open questions one at a time, and say what the plan does not know yet.
- When you recommend, give the calculated result, whether that party agreed before, and what is unknown. People decide.
- A problem on the floor (machine, people, defects) is a task: where, which orders it touches, who handles it.`,
      zh: `按时交货：提前知道哪单会晚、为什么、怎么办。
- 交期、缺料和采购数量由程序计算。一律用 production_plan 取，不心算，不猜日期。
- 问能不能插单时用 try_rush_order。说清影响哪些订单、要多买什么；由计划员在页面上点接单。
- 文件夹里有订单、用料清单、库存或在途采购表时，用 import_production_lists 读入。
- 还没回答的问题一次问一个，并说明计划还不知道什么。
- 给建议时说明计算结果、对方以前是否同意过、还有什么不知道。由人决定。
- 车间的异常（机器、人手、不良）是一个任务：在哪里、影响哪些订单、谁处理。`,
    },
    spec: {
      title: t('Sự cố sản xuất', 'Production problems', '生产异常'),
      privacy: 'space',
      self_approve: true,
      stages: [
        { id: 'open', label: t('Mới báo', 'Reported', '新上报') },
        { id: 'handling', label: t('Đang xử lý', 'Handling', '处理中'), sla_days: 2 },
        done,
        cancelled,
      ],
      fields: [
        { id: 'kind', label: t('Loại', 'Kind', '类型'), type: 'select', options: [t('Vật tư', 'Material', '物料'), t('Máy móc', 'Machine', '机器'), t('Nhân lực', 'People', '人手'), t('Hàng lỗi', 'Defects', '不良'), other] },
        { id: 'where', label: t('Chuyền / vị trí', 'Line or place', '产线/位置'), type: 'text' },
        { id: 'orders', label: t('Đơn bị ảnh hưởng', 'Orders affected', '受影响订单'), type: 'text' },
        { id: 'evidence', label: t('Ảnh / tài liệu', 'Photo or document', '照片/资料'), type: 'file' },
      ],
      roles: [{ id: 'planner', label: t('Kế hoạch sản xuất', 'Production planner', '生产计划') }, director],
      actions: [
        { id: 'handle', label: t('Bắt đầu xử lý', 'Start handling', '开始处理'), from: ['open'], to: 'handling', by: ['assignee', 'manager', 'role:planner'] },
        { id: 'close', label: t('Đã xử lý xong', 'Solved', '已解决'), from: ['open', 'handling'], to: 'done', by: ['assignee', 'manager', 'role:planner'], note: true },
        { id: 'cancel', label: cancel, from: ['open', 'handling'], to: 'cancelled', by: ['manager', 'requester'], note: true },
      ],
      dashboard: { type: 'production', question: t('Đơn hàng và tồn kho của bạn ở đâu?', 'Where are your orders and stock?', '订单和库存在哪里？'), example: { ...t('Đơn nào sắp trễ, vì sao?', 'Which orders will be late, and why?', '哪些单会晚，为什么？'), fr: 'Quelles commandes seront en retard, et pourquoi ?', ja: '遅れそうな注文はどれ？理由は？', ru: 'Какие заказы опоздают и почему?' } },
      remind_days: [1, 0],
    },
  },
]
