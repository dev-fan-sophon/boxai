# Vietnam legal corpus

Public Vietnamese legal texts (not protected by copyright under Article 15 of
the Law on Intellectual Property), split into articles for `src/law.ts` and
the `labor_law_search` / `labor_law_article` tools (named for the first,
labour-only corpus; stored conversations use those names). One JSON file per
document: its number, title, effective date, a note on amendments, source URL
and retrieval date, then `articles: [{ number, title, chapter, text }]`, in the
order of the text. Clauses are separate lines in `text`; tables are rows of
cells joined by ` | `. `chapter` joins Phần, Chương, Mục and Tiểu mục with ` · `.

The labour texts were retrieved on 2026-12-21, the others on 2026-12-24.
Each file's `note` says which amending laws its text includes and which it
does not.

| File | Document | Articles | In force from | Source |
|------|----------|---------:|---------------|--------|
| `blld-2019.json` | Bộ luật Lao động 45/2019/QH14 | 220 | 2021-01-01 | https://vbpl.vn/van-ban/chi-tiet/bo-luat-lao-dong-so-45-2019-qh14--139264 |
| `bhxh-2024.json` | Luật Bảo hiểm xã hội 41/2024/QH15 | 141 | 2025-07-01 | https://vbpl.vn/van-ban/chi-tiet/luat-bao-hiem-xa-hoi-so-41-2024-qh15--175027 |
| `viec-lam-2025.json` | Luật Việc làm 74/2025/QH15 (unemployment insurance: Chapter VII, Articles 29–52) | 55 | 2026-01-01 | https://vbpl.vn/van-ban/chi-tiet/luat-viec-lam-so-74-2025-qh15--179273 |
| `nd-145-2020.json` | Nghị định 145/2020/NĐ-CP (working conditions and labour relations) | 115 | 2021-02-01 | https://vbpl.vn/van-ban/chi-tiet/nghi-dinh-so-145-2020-nd-cp-quy-dinh-chi-tiet-va-huong-dan-thi-hanh-mot-so-dieu-cua-bo-luat-lao-dong-ve-dieu-kien-lao-dong-va-quan-he-lao-dong--152668 |
| `nd-393-2026.json` | Nghị định 393/2026/NĐ-CP (foreign workers in Vietnam; replaces 219/2025/NĐ-CP, which replaced 152/2020/NĐ-CP) | 37 | 2026-12-05 | https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-393-2026-nd-cp-470855.htm (text from the Công báo PDF https://congbaocdn.chinhphu.vn/180507251028987904/2026/10/30/470855-1793261114_v1_1793329896_signed.pdf) |
| `tncn-2025.json` | Luật Thuế thu nhập cá nhân 109/2025/QH15, consolidated text 112/VBHN-VPQH (amended by Luật 09/2026/QH16) | 29 | 2026-07-01; rules on residents' employment income from the 2026 tax period | https://vbpl.vn/van-ban/chi-tiet/van-ban-hop-nhat-so-112-vbhn-vpqh-luat-thue-thu-nhap-ca-nhan-so-109-2025-qh15--c8a8f120-64b1-11f1-8e19-af8449ba8d1f |
| `blds-2015.json` | Bộ luật Dân sự 91/2015/QH13, as promulgated (no amending law) | 689 | 2017-01-01 | https://congbao.chinhphu.vn/van-ban/luat-so-91-2015-qh13-18397.htm |
| `ldn-2020.json` | Luật Doanh nghiệp 59/2020/QH14, consolidated text 67/VBHN-VPQH (amended by 03/2022/QH15 and 76/2025/QH15) | 218 | 2021-01-01; Luật 76/2025 from 2025-07-01 | https://congbao.chinhphu.vn/van-ban/van-ban-hop-nhat-so-67-vbhn-vpqh-45865.htm |
| `tm-2005.json` | Luật Thương mại 36/2005/QH11, consolidated text 113/VBHN-VPQH (amended by 05/2017/QH14, 44/2019/QH14, 75/2025/QH15; not yet by 27/2026/QH16, in force 2027-07-01) | 309 (numbered to 324; repealed Articles 102–116 absent) | 2006-01-01 | https://congbao.chinhphu.vn/van-ban/van-ban-hop-nhat-so-113-vbhn-vpqh-46050.htm |
| `gtgt-2024.json` | Luật Thuế giá trị gia tăng 48/2024/QH15, consolidated text 114/VBHN-VPQH (amended by 90/2025/QH15, 149/2025/QH15, 09/2026/QH16) | 18 | 2025-07-01 | https://congbao.chinhphu.vn/van-ban/van-ban-hop-nhat-so-114-vbhn-vpqh-469597.htm |
| `tndn-2025.json` | Luật Thuế thu nhập doanh nghiệp 67/2025/QH15, consolidated text 113/VBHN-VPQH (amended by 116/2025, 127/2025, 133/2025, 141/2025, 143/2025/QH15 and 09/2026/QH16) | 20 | 2025-10-01, from the 2025 tax period | https://congbao.chinhphu.vn/van-ban/van-ban-hop-nhat-so-113-vbhn-vpqh-469596.htm |
| `qlt-2025.json` | Luật Quản lý thuế 108/2025/QH15 (replaces 38/2019/QH14; not yet amended by 15/2026/QH16, in force 2027-03-01) | 53 | 2026-07-01; Article 13 and household e-invoices from 2026-01-01 | https://congbao.chinhphu.vn/van-ban/luat-so-108-2025-qh15-468670.htm |
| `atvsld-2015.json` | Luật An toàn, vệ sinh lao động 84/2015/QH13, consolidated text 14/VBHN-VPQH (amended by 41/2024/QH15; not yet by 57/2026/QH16, in force 2027-03-01) | 93 | 2016-07-01 | https://congbao.chinhphu.vn/van-ban/van-ban-hop-nhat-so-14-vbhn-vpqh-42949.htm |
| `cong-doan-2024.json` | Luật Công đoàn 50/2024/QH15, consolidated text 90/VBHN-VPQH (amended by 97/2025/QH15) | 37 | 2025-07-01 | https://congbao.chinhphu.vn/van-ban/van-ban-hop-nhat-so-90-vbhn-vpqh-45984.htm |
| `pccc-2024.json` | Luật Phòng cháy, chữa cháy và cứu nạn, cứu hộ 55/2024/QH15, consolidated text 58/VBHN-VPQH (amended by 118/2025/QH15 and 135/2025/QH15) | 55 | 2025-07-01 | https://congbao.chinhphu.vn/van-ban/van-ban-hop-nhat-so-58-vbhn-vpqh-469188.htm |
| `nnn-2014.json` | Luật Nhập cảnh, xuất cảnh, quá cảnh, cư trú của người nước ngoài tại Việt Nam 47/2014/QH13, consolidated text 62/VBHN-VPQH (amended by 51/2019/QH14, 23/2023/QH15, 118/2025/QH15, 103/2025/QH15) | 60 (numbered to 55, with 6a, 16a, 16b, 19a, 45a) | 2015-01-01 | https://congbao.chinhphu.vn/van-ban/van-ban-hop-nhat-so-62-vbhn-vpqh-469192.htm |
| `bvdlcn-2025.json` | Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 (no amending law) | 39 | 2026-01-01 | https://congbao.chinhphu.vn/van-ban/luat-so-91-2025-qh15-45578.htm |

## How the files were made

The labour texts: the vbpl.vn pages embed the document as HTML in their
Next.js payload, with classes `prov-chapter`, `prov-section`, `prov-article`
and `prov-clause`. A one-off script decoded the payload, walked the blocks in
order, started an article at each `Điều N.` heading (headings must come in
sequence, so a quoted "Điều N." inside a clause is not one), and stopped at the
signature, the appendices or the amending law's footnotes in a consolidated
text. Decree 393/2026 is not yet on vbpl.vn in that form, so its Công báo PDF
text was used, with page headers removed and wrapped lines joined.

The texts added on 2026-12-24 come from the signed PDFs on Công báo
(congbao.chinhphu.vn), linked from each file's `source_file` or
`source_files`; vbpl.vn refused the machine that made them. For each law the
newest consolidated text (văn bản hợp nhất) of the Văn phòng Quốc hội was used
when one exists and every amendment it merges is in force; the Tax
Administration Law is the original text, because its only consolidated text
merges an amendment that takes effect in 2027. The script read the PDF text
with its layout: body-size text only (footnotes, which in a consolidated text
cite the amending laws, are left out), page headers and signature stamps
removed, a paragraph started at each indented line, and an article at each
bold `Điều N.` heading in sequence (`Điều 16a.` after 16 is in sequence; after
a section marked "(được bãi bỏ)" the numbering may jump). It stopped at the
consolidation's authentication block or the law's closing line, and dropped
the "(Xem tiếp Công báo …)" / "(Tiếp theo Công báo …)" banners where one
document spans two issues.

Checks after the split: articles in sequence with no gap or duplicate except
where the text marks a section repealed; every word of each body between the
first article and the stop line appears in the output except the "Điều N."
headings; no page header, signature or Công báo banner text left in any
article; no clause run into the previous one; Civil Code Articles 328 and
418, Enterprise Law Article 47, Commercial Law Article 301, VAT Law Article 9,
CIT Law Articles 10 and 19, Foreigners Law Articles 16a and 31, Personal Data
Law Article 9, Trade Union Law Article 29 and Occupational Safety Law Article
39 read in full, and the two formulas compared with the rendered PDF pages.

Fixes by hand: Social Insurance Law Article 38 is printed on vbpl.vn as
"Điêu 38" with its first sentence in the heading; the title was cut to
"Chậm đóng bảo hiểm xã hội bắt buộc, bảo hiểm thất nghiệp". The formulas the
PDFs print as fractions are written on one line, with the denominator or the
bracketed group in parentheses: VAT Law Article 7 clause 1 point k, and CIT
Law Article 7 clauses 1 and 2.

Amendments: the labour texts other than the PIT law are not consolidated;
vbpl.vn marks the Labour Code, the Social Insurance Law and Decree 145/2020 as
partly amended, so read the source page before relying on a clause that may
have changed. For the others, each `note` lists the amending laws merged and
those passed but not yet in force on 2026-12-24.
