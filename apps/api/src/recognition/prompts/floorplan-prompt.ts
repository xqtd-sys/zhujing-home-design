export function buildFloorplanPrompt(width: number, height: number): string {
  return `你是户型图识别助手。输入是一张 ${width}×${height} 像素的户型图采样图。只输出一个 JSON 对象，不要 Markdown 代码块，不要解释，不要输出 JSON 以外的文字。

JSON 结构（所有坐标和尺寸都是整数像素，原点在左上角，x 向右，y 向下）：
{"walls":[{"id":"w1","start":{"x":0,"y":0},"end":{"x":100,"y":0},"thicknessPx":8}],"rooms":[{"id":"r1","name":"客厅","polygon":[{"x":0,"y":0},{"x":100,"y":0},{"x":100,"y":100}]}],"openings":[{"id":"o1","wallId":"w1","type":"door","offsetPx":10,"widthPx":80}],"furniture":[{"id":"f1","name":"沙发","center":{"x":50,"y":50},"widthPx":80,"depthPx":40,"rotation":0}],"warnings":[]}

规则：
1. 墙只画承重墙或隔墙的中心线，必须是水平或垂直；水平墙的 start 是左端点，垂直墙的 start 是上端点；thicknessPx 是墙厚像素估计，不确定时用 8。
2. 房间 polygon 按墙中心线围合，至少 3 个点；无法确定的房间不要输出。
3. 门、窗的 wallId 必须引用 walls 中的 id；offsetPx 从墙的 start 沿墙方向计算；widthPx 是洞口宽度；没有把握就不要输出。
4. 家具只输出清晰可辨的床、沙发、餐桌、椅子、柜子等；center 是外接矩形中心，widthPx/depthPx 是外接矩形宽深，rotation 是角度（0–359，通常为 0）。
5. 所有坐标必须落在 0..${width}（x）和 0..${height}（y）范围内；不要编造不存在的内容；没有内容的数组输出 []；warnings 用中文字符串描述不确定项。
6. 不要输出 JSON 结构之外的任何字段。`
}
