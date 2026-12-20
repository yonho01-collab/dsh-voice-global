/**
 * 0.10.0 发布门禁：一次跑全部套件，给一张能贴进报告的汇总表。
 *
 * 运行：node test/gate-0.10.0.mjs
 * 退出码：0 = 全绿（跳过项单独计数，不算绿）；1 = 有失败。
 *
 * 设计原则：
 *  - 不修改任何既有套件的断言（返工冻结：harness/pipeline/host 只增不改）；
 *  - 失败就是失败，不做「已知失败」豁免，只把可能的环境原因写在提示里；
 *  - 跳过（skip）单独列出来，不并进通过数。
 */
import { spawnSync } from 'node:child_process'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

/** 门禁里的每一道。 */
const SUITES = [
  { id: 'harness', file: 'test/harness.mjs', what: '模块注册 / 槽位 / 切句 / 朗读清洗 / 快捷键（契约层）' },
  { id: 'pipeline', file: 'test/pipeline.mjs', what: '端点、预识别、垫音、插话、挂断、计时（时序层）' },
  { id: 'host', file: 'test/host.mjs', what: '语音频道工作区创建与注册、语音栈守卫（宿主半边）' },
  { id: 'errors', file: 'test/errors.mjs', what: 'C10 错误码 / C11 凭据 ref / C12 自检隔离 / M2 四类失败注入' },
  { id: 'ui-visible', file: 'test/ui-visible.mjs', what: 'R3 AC1/AC4/AC5：错误可见、状态可见宽度 ≥120px（Range 测量）' },
  { id: 'remotes', file: 'test/remotes.mjs', what: '浏览器侧 voiceSpeech/personalAgent 由本包挂载：顺序、幂等、卸载、失败回滚，不带 vendor UI' },
  { id: 'error-card', file: 'test/error-card.mjs', what: '错误卡只按当前错误出麦克风指引；语音/识别失败不串麦克风按钮与提示' },
  { id: 'pacing', file: 'test/pacing.mjs', what: '节奏：900/0 默认、续说撤销猜测、整句首读、垫音/说话状态、失败可见、旧 400/10 提示' },
  { id: 'preview', file: 'test/preview.mjs', what: 'v0.10.3 语音测试：预检/独立 WebAudio/播放完成与超时/取消、result codec 与旧通话消费者兼容' },
  { id: 'wiring', file: 'test/settings-wiring.mjs', what: '设置页接线：speech 卡五个回调、失败不误报成功、切 tab 保草稿（静态断言）' },
  { id: 'settings', file: 'test/settings-real-react.mjs', what: '设置页真实 React：三 tab、草稿保留、保存防重入、凭据 set、providers 生效' },
  { id: 'voice-preview-ui', file: 'test/voice-preview-real-react.mjs', what: 'v0.10.3 真实 React 界面：S1–S7/N1、单请求、保存刷新、通话抢占、切 tab 清理（假 speech + 固定 PCM）' },
  { id: 'voice-preview-audio', file: 'test/voice-preview-real-audio.mjs', what: 'v0.10.3 真实 Chromium AudioContext（--mute-audio）+ 受信任点击：固定 PCM 三块自然 ended 后 S4/context closed（非物理可听）' },
  { id: 'ui-smoke', file: 'test/ui-smoke.mjs', what: '通话窗口 / 侧栏 / 输入框按钮 / 设置页其余检查（Playwright）' },
]

/** 从输出里数 ok / FAIL / skip。 */
function tally(output) {
  const lines = output.split('\n')
  return {
    ok: lines.filter(line => line.startsWith('ok  ') || line.startsWith('ok ')).length,
    fail: lines.filter(line => line.startsWith('FAIL')).length,
    skip: lines.filter(line => line.startsWith('skip')).length,
  }
}

const rows = []
for (const suite of SUITES) {
  const started = Date.now()
  const run = spawnSync(process.execPath, [join(root, suite.file)], {
    cwd: root,
    encoding: 'utf8',
    timeout: 300_000,
    env: process.env,
  })
  const output = `${run.stdout ?? ''}\n${run.stderr ?? ''}`
  const counts = tally(output)
  rows.push({
    ...suite,
    code: run.status,
    ms: Date.now() - started,
    ...counts,
    output,
  })
  console.log(`${run.status === 0 ? '✓' : '✗'} ${suite.id.padEnd(10)} ${suite.file}  ok=${counts.ok} fail=${counts.fail} skip=${counts.skip}  ${Date.now() - started}ms`)
  if (run.status !== 0) {
    for (const line of output.split('\n').filter(item => item.startsWith('FAIL')).slice(0, 10)) {
      console.log(`    ${line}`)
    }
  }
}

const totalFail = rows.reduce((sum, row) => sum + row.fail, 0)
const red = rows.filter(row => row.code !== 0)
const totalOk = rows.reduce((sum, row) => sum + row.ok, 0)
const totalSkip = rows.reduce((sum, row) => sum + row.skip, 0)

console.log('\n================ 0.10.0 发布门禁 ================')
console.log(`套件：${rows.length}  |  ok：${totalOk}  |  fail：${totalFail}  |  skip：${totalSkip}`)
console.log(`红：${red.length === 0 ? '无' : red.map(row => row.id).join('、')}`)
console.log('逐项：')
for (const row of rows) {
  console.log(`  ${row.code === 0 ? '通过' : '失败'}  ${row.id.padEnd(10)} ${String(row.ok).padStart(3)} ok / ${String(row.fail).padStart(2)} fail / ${row.skip} skip`)
}
if (red.some(row => row.id === 'host')) {
  console.log('\n提示：host 套件失败时先确认 index.js 是否含 24a65de（守卫按 loader 作用域解析）。')
  console.log('      旧基线里的 3 条 host 失败来自修复前版本，已不再复现；不要把它当默认失败吞掉。')
}
if (totalSkip > 0) {
  console.log(`\n注意：有 ${totalSkip} 条跳过，跳过不算通过。当前跳过项请看各套件输出。`)
}
console.log('\n门禁结论：' + (red.length === 0 && totalSkip === 0 ? '通过（可以发 RC）' : red.length > 0 ? '未通过（有失败）' : `未通过（有 ${totalSkip} 条跳过，需要签字）`))
// 跳过不算通过：有 skip 时门禁同样为红，必须逐条签字或补成断言。
process.exit(red.length === 0 && totalSkip === 0 ? 0 : 1)
