# 外部计时复核

真实设备检测状态为 **NOT RUN**。本轮完成的是软件事件注入、虚拟帧和真实时间的浏览器流程检查。物理显示、声音到达和输入设备延迟需另用外部设备测量。

1. 按现行测试流程执行。先记录浏览器、操作系统、屏幕及刷新率、音频和输入设备及连接方式、DPR、固定种子和信号条件。保留原始 CSV 和同步记录。
2. 光电二极管记录正式刺激变亮、消失及适用的停止信号颜色变化。麦克风或电气回采记录声音到达有效阈值的时刻。报告阈值、信噪比、采样率和同步误差，并单独记录声音可辨识性。
3. 用有共同外部时间基准的可控 HID 触发按键，覆盖窗前、窗内和窗尾。用同一外部设备同时记录 HID 和光电/音频标记。对齐浏览器单调时间，报告对齐算法及残差。
4. 每设备、模态和刷率单独报告重复数、平均偏差、SD、MAE、P95、最大误差、失效率；分开评价设备内重复与跨设备一致性。浏览器 API 的预计时间、硬件记录、触发时刻保留三列，缺失不填零。

最小记录字段可用 `run_id, trial_id, device_id, browser, refresh_hz, signal_mode, stimulus, software_onset_ms, estimate_onset_ms, physical_onset_ms, physical_offset_ms, hid_trigger_ms, event_time_ms, handling_time_ms, alignment_error_ms, exclusion_reason`。所有外部数据应使用同一外部单调时基或保存换算关系。
