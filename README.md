# Open SST

Open SST 是一个可离线运行的停止信号任务。参与者先根据箭头方向按键，出现停止提示时尽量不按。程序逐试次记录反应和停止信号延迟（SSD），可以查看阶梯如何变化，也可以从 CSV 复核 SSRT。

## 运行

下载并打开 [SST_revised.html](SST_revised.html)（v3.0.3-data）。默认先做 10 个 Go 熟悉试次和 24 个混合练习试次，正式部分为四组，每组 60 个。使用声音提示时，请先完成页面的声音测试。

结束后可导出试次、输入和计时记录。解读 SSRT 前先检查 Go 遗漏、停止反应率和技术排除。浏览器记录的是软件时间，屏幕亮起和声音到达的实际时刻需另行测量。

[方法](docs/METHODS.md) · [数据字典](docs/DATA_DICTIONARY.md) · [验证与测试命令](docs/VALIDATION.md) · [变更记录](CHANGELOG.md)

`samples/` 为自动化试次的模拟导出。引用请保留原作者、项目记录和页面内的 CC BY 4.0 说明。本软件供科研使用，个体临床解释仍待验证。 [Open SST 项目 DOI](https://doi.org/10.5281/zenodo.23099522) · [仓库许可证](LICENSE)

*AI 使用披露：本次仓库迁移、独立测试改编和说明文字有 ChatGPT（Codex）协助。*
