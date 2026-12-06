# 第三轮 Open SST 验证

2026-12-06（北京时间）。以 `13dad86b0f790e685cd7f50ac5b588a599d336d8` 为冻结基线。正式软件为 v3.0.4-data，CSV schema `2.0`，统计版本 `2026.12.6`。固定种子、默认设置、基本范式和原刺激保留。

| 检查 | 实际结果 |
|---|---|
| 单元 | 10 组，通过基线文件对比。 |
| 随机 | 固定种子 20261206，1,200 组协议、10,000 组行为轨迹、10,000 组事件条件、100 个正式规模统计会话，另有 1,000 组专项边界/阶梯。 |
| 浏览器 | Chromium 7 组，Firefox 6 组，包含 SST 240 正式试次及三种信号边界。以虚拟钟推动全程，固定休息纳入端到端检查。 |
| 独立复算 | 1,422 项。覆盖既有指标、历史样例及新增慢反应、错误序列、自相关、输入原始时间和专项计数。固定窗与滚动窗另从原始起点复算覆盖、N、RT 中位数、MAD 和 CV。数值容限为绝对或相对 1e−7。 |
| 故障注入 | 16、50、100、250、500、1000 ms 的受控帧间隔，及实际浏览器短流程中 68 ms 主线程任务。Long Tasks 记录见日志。 |
| 发布候选 | HTML 与本站 index 的 SHA-256 一致；独立 ZIP 的内容与工作树按字节核对。Chromium 生成 3 页 A4。 |

本轮注入夹具根据未来时刻拒绝规则，对齐了浏览器虚拟时间，人工指针显式设置主指针。真实阻塞最初从自动化求值任务触发，SST 未观测到 Long Tasks 条目；改用页面自身定时器调度后记录通过。CPT 一次初测出现合法的技术排除，复核采用实际终态及有效分母守恒。模型门禁、覆盖或参数恢复失败见单独记录。本轮未运行真实显示/声学/HID 外设、CPU 限速、Safari、Edge、真实移动设备、真人信效度或临床效度。

已核查 Pages 在线入口返回 HTTP 200，文件与候选 HTML 逐字节相同。 [在线入口](https://bg5dlk.github.io/OpenCPT/sst/)

## 复现命令

```bash
node tests/unit.cjs /path/to/baseline/SST_revised.html
node tests/property.cjs 20261206
test_output=$(mktemp -d)
SAMPLE_DIR="$test_output" PDF_DIR="$test_output" node tests/browser.cjs Chromium
SAMPLE_DIR="$test_output" node tests/browser.cjs Firefox
node tests/fault.cjs
python3 tests/reference.py samples/*.csv "$test_output"/*.csv
OPENBLAS_NUM_THREADS=1 python3 tests/models.py
```

Node 24.22.3 和 Python 3.12.14。浏览器脚本依赖 Playwright，可指定 `PLAYWRIGHT_MODULE`、`CHROMIUM_PATH` 与 `PLAYWRIGHT_BROWSERS_PATH`。模型运行用 NumPy 2.3.5、SciPy 1.17.0。 [实际日志](TEST_LOG.txt) · [模型验证](MODEL_VALIDATION.md) · [外部计时](EXTERNAL_TIMING.md)

---

# Open SST 验证记录

2026-12-06 在独立仓库重新执行。浏览器输入为模拟，时间以虚拟时钟推进，视听输出使用受控测试夹具。

| 检查 | 实际结果 |
|---|---|
| 软件文件 | HTML 与迁移来源逐字节一致。 |
| 单元测试 | 10 组，通过历史基线核对（含参数或配置及 CSV 列）。 |
| Chromium / Firefox | 6 / 5 组通过。两个浏览器均完成默认 240 个正式试次，含 34 个练习试次。 |
| 独立复算 | 794 项，含现有历史样例与本次运行的浏览器导出。容差绝对或相对 1e−7。 |
| 打印 | Chromium 实际生成 A4。 |

完整的执行输出见 [TEST_LOG.txt](TEST_LOG.txt)。

## 复现

日常运行仅需浏览器。以下命令需要 Node.js、Python 3 和 Playwright。用历史基线 HTML 作为单元测试的可选参数，可启用冻结比较。

```bash
node tests/unit.cjs
python3 tests/reference.py samples/*.csv
test_output=$(mktemp -d)
SAMPLE_DIR="$test_output" PDF_DIR="$test_output" node tests/browser.cjs Chromium
SAMPLE_DIR="$test_output" node tests/browser.cjs Firefox
python3 tests/reference.py samples/*.csv "$test_output"/*.csv
```

形如 `node tests/unit.cjs /path/to/SST_revised.html` 的参数用于传入历史基线。浏览器可通过 `CHROMIUM_PATH`、`PLAYWRIGHT_MODULE` 和 `PLAYWRIGHT_BROWSERS_PATH` 指定。本次 Chromium 使用离线请求拦截加载本地文件字节，Firefox 使用离线 `file:`。

本次测试覆盖软件流程、计分和导出。硬件计时、真实移动设备及真人信效度尚待验证。
