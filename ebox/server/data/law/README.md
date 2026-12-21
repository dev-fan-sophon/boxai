# Vietnam labour-law corpus

Public Vietnamese legal texts (not protected by copyright under Article 15 of
the Law on Intellectual Property), split into articles for `src/law.ts` and
the `labor_law_search` / `labor_law_article` tools. One JSON file per
document: its number, title, effective date, source URL and retrieval date,
then `articles: [{ number, title, chapter, text }]`, in the order of the text.
Clauses are separate lines in `text`; tables are rows of cells joined by ` | `.

Retrieved on 2026-12-21.

| File | Document | Articles | In force from | Source |
|------|----------|---------:|---------------|--------|
| `blld-2019.json` | Bộ luật Lao động 45/2019/QH14 | 220 | 2021-01-01 | https://vbpl.vn/van-ban/chi-tiet/bo-luat-lao-dong-so-45-2019-qh14--139264 |
| `bhxh-2024.json` | Luật Bảo hiểm xã hội 41/2024/QH15 | 141 | 2025-07-01 | https://vbpl.vn/van-ban/chi-tiet/luat-bao-hiem-xa-hoi-so-41-2024-qh15--175027 |
| `viec-lam-2025.json` | Luật Việc làm 74/2025/QH15 (unemployment insurance: Chapter VII, Articles 29–52) | 55 | 2026-01-01 | https://vbpl.vn/van-ban/chi-tiet/luat-viec-lam-so-74-2025-qh15--179273 |
| `nd-145-2020.json` | Nghị định 145/2020/NĐ-CP (working conditions and labour relations) | 115 | 2021-02-01 | https://vbpl.vn/van-ban/chi-tiet/nghi-dinh-so-145-2020-nd-cp-quy-dinh-chi-tiet-va-huong-dan-thi-hanh-mot-so-dieu-cua-bo-luat-lao-dong-ve-dieu-kien-lao-dong-va-quan-he-lao-dong--152668 |
| `nd-393-2026.json` | Nghị định 393/2026/NĐ-CP (foreign workers in Vietnam; replaces 219/2025/NĐ-CP, which replaced 152/2020/NĐ-CP) | 37 | 2026-12-05 | https://congbao.chinhphu.vn/van-ban/nghi-dinh-so-393-2026-nd-cp-470855.htm (text from the Công báo PDF https://congbaocdn.chinhphu.vn/180507251028987904/2026/10/30/470855-1793261114_v1_1793329896_signed.pdf) |
| `tncn-2025.json` | Luật Thuế thu nhập cá nhân 109/2025/QH15, consolidated text 112/VBHN-VPQH (amended by Luật 09/2026/QH16) | 29 | 2026-07-01; rules on residents' employment income from the 2026 tax period | https://vbpl.vn/van-ban/chi-tiet/van-ban-hop-nhat-so-112-vbhn-vpqh-luat-thue-thu-nhap-ca-nhan-so-109-2025-qh15--c8a8f120-64b1-11f1-8e19-af8449ba8d1f |

## How the files were made

The vbpl.vn pages embed the document as HTML in their Next.js payload, with
classes `prov-chapter`, `prov-section`, `prov-article` and `prov-clause`.
A one-off script decoded the payload, walked the blocks in order, started an
article at each `Điều N.` heading (headings must come in sequence, so a quoted
"Điều N." inside a clause is not one), and stopped at the signature, the
appendices or the amending law's footnotes in a consolidated text. Decree
393/2026 is not yet on vbpl.vn in that form, so its Công báo PDF text was
used, with page headers removed and wrapped lines joined.

Checks after the split: every document numbers its articles 1..N with no gap
or duplicate (220 for the Labour Code); spot checks of Labour Code Articles 25,
36, 98 and 220, Social Insurance Law Articles 2, 31, 33, 34 and 141, Employment
Law Articles 2, 31, 33 and 34, PIT Law Articles 9, 10 and 21, and Decree 393
Articles 8, 20 and 36 against the source pages.

Fixes by hand: Social Insurance Law Article 38 is printed on vbpl.vn as
"Điêu 38" with its first sentence in the heading; the title was cut to
"Chậm đóng bảo hiểm xã hội bắt buộc, bảo hiểm thất nghiệp".

Amendments after these texts are not merged, except in the consolidated PIT
law. vbpl.vn marks the Labour Code, the Social Insurance Law and Decree
145/2020 as partly amended; read the source page before relying on a clause
that may have changed.
