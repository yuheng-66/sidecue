# 分享與多人使用指南（Sharing & Distribution Guide）

這份指南說明如何把 **Personal Interview Copilot** 安全、低成本地分享給朋友、同學或其他工程師使用。

---

## 核心架構：為什麼可以放心給別人用（BYOK 模式）

目前這個 App 採用 **BYOK（Bring Your Own Key）本地架構**，你的帳號與 API 額度不會被其他人消耗：

1. **每個使用者各自輸入自己的 Key**
   - 對方啟動 App 後，會先看到 **Quick Setup** 3 步驟導引卡，照著去 [Google AI Studio](https://aistudio.google.com/apikey) 申請一組免費的 Gemini API Key 貼上即可使用（或改用本機 Ollama 離線模型）。
   - **你（開發者／分享者）完全不用負擔任何 API 費用**。
2. **個人資料與金鑰 100% 留在使用者自己電腦上**
   - Desktop 設定頁輸入的 API Key 只存在使用者電腦的 Electron `localStorage`（不會寫進程式碼，也不會傳到手機畫面或任何外部伺服器）。
   - 本機 `.env` 與 `profile.md` 皆已列入 `.gitignore`，只讀本地檔案。
   - 手機陪伴模式每次啟動都會重新產生 192-bit 隨機 session token，且二維碼（`lib/qr-svg.js`）完全在本地端離線生成 SVG。

---

## 分享前必做：5 點隱私自我檢查

在把 GitHub Repo 設為 Public 或發佈安裝檔之前，請快速確認以下 5 件事：

1. **確認沒有提交任何私有檔案**：檢查 repo 內只有 `.env.example` 和 `profile.example.md`，沒有 `.env`、`profile.md` 或 `.companion-runtime.json`。
2. **確認 Git 歷史乾淨**：如果你曾在早期 commit 不小心提交過真實 API Key，請務必到 Google AI Studio **作廢並重發一組新 Key**（單純靠新 commit 刪除檔案，舊 commit 歷史仍看得到）。
3. **本機 `localStorage` 不會跟著安裝包走**：你自己在開發機輸入過的 API Key 和履歷存在作業系統的使用者資料夾（macOS 在 `~/Library/Application Support/Personal Interview Copilot/`，Windows 在 `%APPDATA%\Personal Interview Copilot\`），執行 `npm run build-mac` 或 `npm run build-win` 打包出來的 `.dmg` / `.exe` **不會包含你的本機設定**。
4. **預設隱私安全**：App 預設啟動為 **`Caption Only`** 模式，且手機端預設綁定 `127.0.0.1`（僅本機），除非使用者自己切換，否則不會對同區網開放。
5. **保留開源授權**：專案沿用上游 `pyk-boo/ai-interview-helper` 的 MIT License，請保留 `LICENSE` 與來源標註。

---

## 兩種發佈方式

### 方式一：打包成雙擊安裝檔給一般使用者（推薦）

非工程師不需要安裝 Node.js、Git 或開啟終端機，直接拿 `.dmg` 或 `.exe` 即可使用。

#### 1. 透過 GitHub Actions 自動打包（免兩台電腦）
只要建立版本標籤並推送到 GitHub，`.github/workflows/release.yml` 會先執行 `npm test`，通過後分別在雲端 macOS 與 Windows Runner 自動建置並上傳為 GitHub Draft Release：

```bash
git checkout main
git pull
git tag v0.2.0
git push origin v0.2.0
```

完成後前往 GitHub Repository → **Releases**：
- **macOS**：下載 `*.dmg`（拖進 Applications 即可）。
- **Windows**：下載 `Personal-Interview-Copilot-Setup.exe`（標準安裝檔）或 `Personal-Interview-Copilot-Portable.exe`（免安裝綠色版）。

> 如果你是從其他帳號 Fork 或因為 OAuth 權限未包含 `workflow` scope 而無法推送 `.github/workflows/release.yml`，可改在 GitHub 網頁版直接新增 `.github/workflows/release.yml`，或改用下方本機打包。

#### 2. 本機直接打包
在 Mac 上產生 macOS `.dmg`：
```bash
npm ci
npm run build-mac
# 產物輸出至 dist/
```

在 Windows 上產生 `.exe`（Setup + Portable）：
```bash
npm ci
npm run build-win
# 產物輸出至 dist/
```

#### ⚠️ 提醒收件人：未簽章應用程式的首次開啟提示
由於個人開源專案未付費購買 Apple Developer ID 與 Windows EV Code Signing 憑證，第一次打開安裝檔時系統會顯示安全提醒：
- **macOS**：對 App 按右鍵 →「打開（Open）」，或在終端機執行 `xattr -cr "/Applications/Personal Interview Copilot.app"`。
- **Windows**：SmartScreen 跳出警告時，點擊「其他資訊（More info）」→「仍要執行（Run anyway）」。

---

### 方式二：讓工程師朋友直接 `git clone` 跑源碼

如果對方有安裝 Node.js 18+，可以直接提供這個 4 步驟指令給他們：

```bash
git clone https://github.com/yuheng-66/personal-interview-copilot.git
cd personal-interview-copilot
npm ci
npm start
```

需要自訂履歷背景時：
```bash
cp profile.example.md profile.md
# 編輯 profile.md 填入自己的學經歷與專長（不會被 git 追蹤）
```

---

## 給新使用者的 3 分鐘上手步驟

可以直接複製以下說明貼給拿到 App 的朋友：

1. **貼上免費 Gemini Key**
   - 打開 App 後，依上方 **Quick Setup** 提示到 Google AI Studio 免費申請一組 Key（`AIza...`）。
   - 貼進 **Chat → Settings (⚙) → Gemini ⭐** 欄位，按 **🔌 Test Gemini API** 確認綠燈連線。
2. **選好音訊來源**
   - 點 **Audio** 分頁：
     - **自己練習 / 模擬面試**：直接選電腦麥克風（`Mic`）。
     - **同步收音遠端會議（Zoom / Meet / Teams）**：macOS 請安裝免費的 BlackHole 並建立 Multi-Output Device；Windows 請開啟「立體聲混音（Stereo Mix）」或安裝 VB-Cable，再於 Audio 分頁選取該虛擬裝置。
   - **Live Caption Slice** 建議維持 `1.5s`（網速穩定可調成 `1.2s`），並保持勾選 **Live zh-TW translation**。
3. **驗證並開始**
   - 點 **✓ Save & Start Session**。
   - 先點聊天列下方的 **Sample** 按鈕，不需麥克風也能立刻測試英文題目翻譯與排版。
   - 按 `Ctrl+Shift+L`（macOS 為 `Cmd+Shift+L`）開始即時收音；頂端會出現即時英文＋繁中字幕條（`Live Caption Banner`）。
4. **（選用）用手機當雙螢幕字幕機**
   - 切到 **Mobile** 分頁：
     - 若電腦與手機都在同一個安全私人 Wi-Fi，將模式切為 **LAN Wi-Fi** 後按 **▶ Start Companion**。
     - 若需要在外透過 4G/5G 或不信任的公用網路連線，請改用 **Tailscale only** 模式（雙方裝置登入同一個 Tailscale 帳號）。
   - 直接用手機相機掃描畫面內離線產生的 QR Code 即可於 Safari／Chrome 開啟純淨唯讀畫面；用完記得按 **■ Stop Server**。

---

## 附錄：CI / Release Workflow 完整 YAML（備用參考）

本專案已附上 `.github/workflows/release.yml`；若需要在其他分支手動建立，完整內容如下：

```yaml
name: Test and Build Releases

on:
  pull_request:
    branches: [main]
  push:
    branches: [main]
    tags: ['v*']

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      - run: npm ci
      - run: npm test
      - run: node --check main.js preload.js lib/*.js

  build:
    needs: test
    if: startsWith(github.ref, 'refs/tags/v')
    permissions:
      contents: write
    strategy:
      fail-fast: false
      matrix:
        include:
          - os: macos-latest
            cmd: npx electron-builder --mac --publish never
          - os: windows-latest
            cmd: npx electron-builder --win --publish never
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      - run: npm ci
      - run: ${{ matrix.cmd }}
        env:
          CSC_IDENTITY_AUTO_DISCOVERY: false
      - uses: softprops/action-gh-release@v2
        with:
          draft: true
          generate_release_notes: true
          files: |
            dist/*.dmg
            dist/*.exe
            dist/*.blockmap
            dist/latest*.yml
```
