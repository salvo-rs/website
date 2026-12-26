# Salvo 网站项目

这是 Salvo 的官方文档项目，基于 [Rspress](https://rspress.dev/) 构建。

## 环境准备

本项目使用 [pnpm](https://pnpm.io/) 作为包管理器和运行时环境。在开始之前，请确保已安装 pnpm：

```bash
# 安装pnpm
curl -fsSL https://get.pnpm.io/install.sh | sh -
```

## 安装依赖

使用pnpm安装项目依赖：

```bash
pnpm install
```

## 项目结构

本项目包含以下主要目录：

- `docs`: 文档源文件目录，包含所有 Salvo 的官方文档内容
- `utils`: 实用工具脚本目录，用于辅助文档生成和维护的各种脚本
- `codes`: Salvo 库仓库中的示例代码，直接从 Salvo 主仓库复制而来

## 翻译文档

先用 `pnpm translate --provider deepseek --dry-run` 预览服务地址、模型和待翻译页数。预览只读取本地文件，不写入文件或发送请求。可选服务为 `moonshot`、`deepseek` 和 `openai`，分别使用 `MOONSHOT_API_KEY`、`DEEPSEEK_API_KEY` 和 `OPENAI_API_KEY`。仅配置一个密钥时可以省略 `--provider`。去掉 `--dry-run` 后脚本会向所选服务发送各待翻译页面的全文，提交前请检查差异并预览页面。

`utils/locales.json` 指定各语言的翻译来源。脚本会保留没有末尾摘要标记的已有文档。删除标记即可转为人工维护。翻译失败或翻译期间文件发生变化时，命令会返回非零退出码。执行 `pnpm test:utils` 可离线运行测试。

服务未正常完成响应，或译文改动了页首配置键、标题层级、代码围栏、选项卡、表格行或引用标签时，脚本会报错并保留原文件。即使源文件摘要吻合，脚本也会先检查译文结构。若检查失败，请对照原文修复译文后重新运行 `pnpm test:utils`，并人工核对正文。

首次运行时，脚本会为缺少 `_nav.json` 或 `_meta.json` 的语言复制初始配置，之后请在对应语言目录编辑。已有配置始终保留，预览和正式运行都会在 `localizedDifferences` 中列出有差异的路径，便于在源导航变更时核对。脚本只同步图片以及 `LLMs/` 下的 Markdown 文件，其他非文档文件会跳过。

## 开发指南

启动开发服务器：

```bash
pnpm run dev
```

构建生产版本：

```bash
pnpm run build
```

本地预览生产构建：

```bash
pnpm run preview
```

## 贡献指南

我们欢迎每一位对 Salvo 感兴趣的开发者参与文档的改进和完善。您可以通过以下方式贡献：

- 提交错误修复或文档更新
- 改进现有文档的内容和结构

提交贡献前，请确保您的更改符合项目的风格和标准。

感谢您对 Salvo 项目的支持！
