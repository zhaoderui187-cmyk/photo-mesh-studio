# 塑形 · 单图 3D 实验室 / Formfield

一个在自己电脑上运行的小工具：选一张物体图，生成可旋转的网格，用聚合、爆散或环绕粒子预览，下载 GLB。默认模式无账号、无依赖、无外部网络请求。

## 1. 解压即可运行

需要 Python 3.10 或更新版本、较新的 Edge / Chrome / Firefox。**不要双击打开** `web/index.html`，先在项目根目录启动服务器：

```powershell
# Windows 11（PowerShell）
py -3 server.py
```

```bash
# Linux / macOS
python3 server.py
```

打开终端显示的 [http://127.0.0.1:8765](http://127.0.0.1:8765)。首次打开会自动生成内置的琥珀机器人。换图后点「生成模型」，拖动旋转、滚轮缩放，或使用方向键和 +/-；「正视」和「复位」能回到预设视角。下方可调粒子数量和强度，点击「重播」再次播放。「下载 GLB」输出带顶点色的网格，不含特效。端口被占用时，加 `--port 8766`。

### 两种生成方式怎么选

| 方式 | 输出是什么 | 何时使用 |
| --- | --- | --- |
| 离线浮雕（默认） | 根据轮廓和明暗起伏生成有侧壁、平背的封闭外形。明暗不是物体真实深度。 | 无 GPU 的快速演示、徽章、浅浮雕；适合透明底或纯色背景。 |
| TripoSR（自行安装并启用） | 从单图推断正面、侧面与背面的顶点色 3D 三角网格。没拍到的部分是模型推断，不是真值。 | 想得到可绕看的完整形状。照片尽量是一个清楚、居中的不透明物体，不要杂乱背景、玻璃或大反光。 |

- 默认浮雕在浏览器本身计算，照片不会发给本机服务器。带透明通道的图片通常最稳；纯色方案只尝试抠除从图边连通的背景，不分割复杂场景。如果纯色主体被误抠，关闭「尝试移除纯色背景」再生成。
- AI 模式只把缩小、重编码的 PNG 发到本机 Python 服务；不接云 API。推理阶段使用本地权重、离线缓存、禁止 Python 网络调用，服务结束任务后清理临时图片和模型。第三方模型代码与权重只从可信来源获取；离线选项不是针对不可信扩展的系统沙箱。
- WebGL 2 不可用时用 CPU Canvas 预览。复杂 AI 网格在 CPU 预览会抽样，原始下载文件不变。不提供真实尺度、拓扑重建精度或工程级几何保证。

## 2. 可选：在本机启用真正的 AI 补全

优先用 Linux 或 Windows 11 的 WSL2 Linux 环境。上游的 [torchmcubes](https://github.com/tatsy/torchmcubes) 需要 C++20 和 CMake 3.24+ 编译环境；原生 Windows 的编译器、 CUDA / PyTorch 匹配需自行配置。可先用 CPU 低分辨率冒烟，正式体验建议 NVIDIA GPU；时间与显存视硬件、分辨率而变。

1. 准备 Python 3.11 环境、Git、C++ 编译器、CMake；从 [PyTorch 官方安装页](https://pytorch.org/get-started/locally/) 获取适合 CPU 或 CUDA 的 PyTorch 2.x（建议支持 `weights_only` 的版本）。以下命令在 **Formfield 根目录** 的 Linux/WSL Bash 执行。
2. 拉取 [官方 TripoSR 仓库](https://github.com/VAST-AI-Research/TripoSR) 并装依赖。在没有 CUDA 编译工具包的环境里，先用 CPU 构建验证，不需要申请 API key。

```bash
python3.11 -m venv .venv-ai
source .venv-ai/bin/activate
python -m pip install --upgrade pip
# CPU 安装示例；CUDA 请换成 PyTorch 官方页面给出的对应命令。
python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
git clone https://github.com/VAST-AI-Research/TripoSR.git local-models/TripoSR
python -m pip install -r requirements-triposr.txt
python -m pip install "scikit-build-core>=1" "pybind11>=2.10"
python -m pip install --no-build-isolation "git+https://github.com/tatsy/torchmcubes.git"
```

3. **仅这一步需要联网下载**模型相关文件。官方 [TripoSR 权重](https://huggingface.co/stabilityai/TripoSR/tree/main) 和 [DINO 配置](https://huggingface.co/facebook/dino-vitb16) 与默认离线程序分开，不在交付包里。上游 tokenizer 初始化仍依赖 DINO 配置，即使 TripoSR 权重已经在磁盘；只需 DINO 的配置文件，不需另下载 DINO 权重。

```bash
python -c "from huggingface_hub import snapshot_download, hf_hub_download; snapshot_download('stabilityai/TripoSR', allow_patterns=['config.yaml','model.ckpt'], local_dir='local-models/weights'); hf_hub_download('facebook/dino-vitb16','config.json',cache_dir='local-cache/hub')"
python server.py --triposr local-models/TripoSR --weights local-models/weights --cache local-cache/hub --device cpu --resolution 96
```

使用 NVIDIA GPU 时，把启动命令的 `--device cpu --resolution 96` 换为 `--device cuda:0 --resolution 128`，确认成功后再尝试 192 或 256。页面选择「AI 补全 3D · TripoSR」再点生成。若报依赖缺失，请确认服务在同一个虚拟环境内运行；若找不到 DINO 配置，先确认上述下载缓存路径无误。CPU 默认超时 900 秒，可用 `--timeout` 调整。

这条路径调用上游的 `TSR.from_pretrained → forward → extract_mesh`，输出使用上游网页示例的朝向处理，不使用外部去背景服务。安装与真实权重推理不属于默认模式验收；若未自行安装，AI 选项会明确不可用而不是偷偷换成浮雕。

## 3. 测试与目录

```bash
node --test tests/mesh.test.mjs
python3 -B -m unittest discover -s tests
# 可选浏览器测试（测试开发依赖，不是运行依赖）
python3 -m pip install playwright
python3 -m playwright install chromium
python3 -B tests/browser_check.py
```

- `server.py`：仅监听 127.0.0.1，静态资源、可选推理和校验。
- `web/`：中文界面、原创透明底示例、浮雕、GLB、WebGL / CPU 预览。
- `triposr_infer.py`：可选推理进程。
- 浮雕算法与前端以原项目源码提供。AI 模型和第三方依赖遵循各自的许可；项目不随包分发上游代码或权重。

若下载的是含 Git 历史的交付 ZIP，除了可直接打开的 `photo-mesh-studio/` 源码之外，还有 `photo-mesh-studio.bundle`。可用以下命令从本地包还原完整仓库，无需 GitHub 登录：

```bash
git clone photo-mesh-studio.bundle photo-mesh-studio-git
```
