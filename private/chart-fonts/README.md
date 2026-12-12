# 图表导出字体

Noto Sans SC Regular（简体中文完整区域字库），SIL Open Font License 1.1；原许可见 LICENSE。

来源：https://github.com/notofonts/noto-cjk/blob/main/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf

SHA-256：`faa6c9df652116dde789d351359f3d7e5d2285a2b2a1f04a2d7244df706d5ea9`。此文件只进入图表服务端导出运行包，不进入地图或普通网页首屏。随包字体保证 PNG 在无系统中文字体的 Linux 运行时仍能绘制中文，不在生成时联网取字体。

PDF 使用 `NotoSansSC-PdfRegular.ttf`，来自 Google Fonts 的 Noto Sans SC TrueType 可变字体，按 `wght=400` 固定为 Regular，避免 CFF/OpenType 在部分 PDF 阅读器中的嵌入类型差异；许可见 PDF-FONT-LICENSE。

原始来源：https://github.com/google/fonts/blob/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf

使用 FontTools 4.62.1：`instantiateVariableFont(font, {'wght': 400}, inplace=True, updateFontNames=True)` 后保存；产物 SHA-256 为 `c047e310a7bc5f52fcd27e4fe4ffc4e0ef7e386cddeb390e3c713a79f69b4825`。字体只用于服务端 PDF 子集嵌入，不在运行时联网下载，也不修改既有 PNG 字体。

PPT Studio 的 PDF 衬线标题使用 `../pitch-fonts/NotoSerifSC-Pitch.ttf`，字体版权为 Adobe 2017–2024，随附 Google Fonts 的 SIL OFL 1.1 许可见 PITCH-SERIF-LICENSE。仅在标题需要时读取，导出时只嵌入使用到的字形。整段超出覆盖范围时回退到 Noto Sans SC。网页不下载此文件。

- 上游 [Google Fonts Noto Serif SC](https://github.com/google/fonts/blob/main/ofl/notoserifsc/NotoSerifSC%5Bwght%5D.ttf) 的 SHA-256 为 `050080d9255a86808f2945bffac582b31ef32bc36411ce29563b4961670c66f9`。
- 使用 FontTools 4.62.1，加载时设置 `recalcTimestamp=False`。先用 `subset.Subsetter` 关闭 hinting，保留 GB2312 可解码字符及 U+0020–00FF、U+2000–206F、U+3000–303F、U+FF01–FFEE。再执行 `instantiateVariableFont(font, {'wght': 400}, inplace=True, updateFontNames=True)`。产物覆盖 7,812 个码位，SHA-256 为 `e2d8be7fbb085599c4edc5825ca590889f048ef77846d13a29cec164bb9aded3`。
