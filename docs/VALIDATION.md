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
