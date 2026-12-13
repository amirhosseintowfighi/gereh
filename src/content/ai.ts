/* Copy for the AI API: quick-start snippets (panel and docs share them), landing-page features and FAQ. */

export type AiSnippet = { id: string; label: string; icon: string; note: string; lang: string; code: (base: string, key: string) => string };

export const AI_SNIPPETS: AiSnippet[] = [
  {
    id: "claude-code", label: "Claude Code", icon: "terminal", lang: "bash",
    note: "Claude Code مستقیم با فرمت Anthropic به گره وصل می‌شود؛ ابزارها، استریم و فایل‌خوانی همه کار می‌کنند. هر مدل دیگری (GPT، Gemini، DeepSeek…) را هم می‌توانید به‌جای Claude بگذارید.",
    code: (base, key) => `export ANTHROPIC_BASE_URL=${base}
export ANTHROPIC_AUTH_TOKEN=${key}
export ANTHROPIC_MODEL=anthropic/claude-opus-5.5
export ANTHROPIC_DEFAULT_SONNET_MODEL=anthropic/claude-sonnet-5.5
export ANTHROPIC_DEFAULT_HAIKU_MODEL=anthropic/claude-haiku-5.5
claude`,
  },
  {
    id: "codex", label: "Codex CLI", icon: "code-xml", lang: "toml",
    note: "در ‎~/.codex/config.toml بگذارید و کلید را در متغیر GEREH_API_KEY قرار دهید (export GEREH_API_KEY=…).",
    code: (base) => `model = "openai/gpt-5.5"
model_provider = "gereh"

[model_providers.gereh]
name = "Gereh"
base_url = "${base}/v1"
env_key = "GEREH_API_KEY"
wire_api = "responses"`,
  },
  {
    id: "openai", label: "OpenAI SDK", icon: "braces", lang: "python",
    note: "هر برنامه یا کتابخانه سازگار با OpenAI (LangChain، n8n، Cursor، Continue، LibreChat…) فقط با تغییر base URL کار می‌کند.",
    code: (base, key) => `from openai import OpenAI

client = OpenAI(base_url="${base}/v1", api_key="${key}")
r = client.chat.completions.create(
    model="openai/gpt-5.5",  # یا anthropic/claude-sonnet-5.5، google/gemini-3.7-flash، …
    messages=[{"role": "user", "content": "سلام!"}],
)
print(r.choices[0].message.content)`,
  },
  {
    id: "anthropic", label: "Anthropic SDK", icon: "sparkles", lang: "python",
    note: "SDK رسمی Anthropic؛ ابزارها (tool use)، تصویر و استریم پشتیبانی می‌شوند.",
    code: (base, key) => `import anthropic

client = anthropic.Anthropic(base_url="${base}", api_key="${key}")
msg = client.messages.create(
    model="anthropic/claude-sonnet-5.5", max_tokens=1024,
    messages=[{"role": "user", "content": "سلام!"}],
)
print(msg.content[0].text)`,
  },
  {
    id: "gemini", label: "Gemini SDK", icon: "gem", lang: "python",
    note: "SDK گوگل (google-genai) با آدرس گره؛ مدل‌های دیگر هم با همین فرمت قابل فراخوانی‌اند.",
    code: (base, key) => `from google import genai

client = genai.Client(api_key="${key}", http_options={"base_url": "${base}"})
r = client.models.generate_content(model="google/gemini-3.7-flash", contents="سلام!")
print(r.text)`,
  },
  {
    id: "openai-js", label: "OpenAI SDK (JS)", icon: "braces", lang: "javascript",
    note: "کتابخانه رسمی openai برای Node.js؛ chat، embeddings، images و audio همه با همین client کار می‌کنند.",
    code: (base, key) => `import OpenAI from "openai";

const client = new OpenAI({ baseURL: "${base}/v1", apiKey: "${key}" });
const r = await client.chat.completions.create({
  model: "deepseek/deepseek-v4-flash-0731", // هر شناسه از GET /v1/models
  messages: [{ role: "user", content: "سلام!" }],
});
console.log(r.choices[0].message.content);

const e = await client.embeddings.create({ model: "openai/text-embedding-3-small", input: ["متن اول", "متن دوم"] });
console.log(e.data[0].embedding.length);`,
  },
  {
    id: "vercel-ai", label: "Vercel AI SDK", icon: "zap", lang: "typescript",
    note: "با @ai-sdk/openai-compatible (یا createOpenAI) و آدرس گره؛ streamText، generateText و embed پشتیبانی می‌شوند.",
    code: (base, key) => `import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { streamText } from "ai";

const gereh = createOpenAICompatible({ name: "gereh", baseURL: "${base}/v1", apiKey: "${key}" });
const result = streamText({ model: gereh("anthropic/claude-sonnet-5.5"), prompt: "یک شعر کوتاه بنویس" });
for await (const part of result.textStream) process.stdout.write(part);`,
  },
  {
    id: "n8n", label: "n8n", icon: "workflow", lang: "text",
    note: "در n8n یک اعتبارنامه از نوع OpenAI بسازید؛ نودهای OpenAI Chat Model، Embeddings OpenAI و AI Agent بدون تغییر کار می‌کنند.",
    code: (base, key) => `Credentials › New › OpenAI API
  API Key:   ${key}
  Base URL:  ${base}/v1

AI Agent › Chat Model › OpenAI Chat Model
  Credential: (همین اعتبارنامه)
  Model:      From list (فهرست از /v1/models خوانده می‌شود)`,
  },
  {
    id: "openwebui", label: "Open WebUI", icon: "bot", lang: "bash",
    note: "Open WebUI را با اتصال OpenAI گره اجرا کنید؛ همه مدل‌های گفتگو در فهرست مدل‌ها ظاهر می‌شوند (یا از Admin › Settings › Connections اضافه کنید).",
    code: (base, key) => `docker run -d -p 3000:8080 \
  -e OPENAI_API_BASE_URL=${base}/v1 \
  -e OPENAI_API_KEY=${key} \
  -v open-webui:/app/backend/data \
  --name open-webui ghcr.io/open-webui/open-webui:main`,
  },
  {
    id: "cline", label: "Cline", icon: "code-xml", lang: "text",
    note: "در افزونه Cline (VS Code): Settings › API Provider را «OpenAI Compatible» بگذارید.",
    code: (base, key) => `API Provider:  OpenAI Compatible
Base URL:      ${base}/v1
API Key:       ${key}
Model ID:      anthropic/claude-sonnet-5.5   (هر شناسه از GET /v1/models)`,
  },
  {
    id: "cursor", label: "Cursor", icon: "mouse-pointer-click", lang: "text",
    note: "در Cursor: Settings › Models. کلید گره را در OpenAI API Key بگذارید، «Override OpenAI Base URL» را روشن کنید و شناسه مدل را با «+ Add model» اضافه کنید.",
    code: (base, key) => `OpenAI API Key:            ${key}
Override OpenAI Base URL:  ${base}/v1
Add model:                 anthropic/claude-sonnet-5.5
                           openai/gpt-5.5`,
  },
  {
    id: "continue", label: "Continue", icon: "code-xml", lang: "yaml",
    note: "در ‎~/.continue/config.yaml (افزونه Continue برای VS Code و JetBrains):",
    code: (base, key) => `models:
  - name: Claude Sonnet (Gereh)
    provider: openai
    model: anthropic/claude-sonnet-5.5
    apiBase: ${base}/v1
    apiKey: ${key}
    roles: [chat, edit, apply]
  - name: Embeddings (Gereh)
    provider: openai
    model: openai/text-embedding-3-small
    apiBase: ${base}/v1
    apiKey: ${key}
    roles: [embed]`,
  },
  {
    id: "aider", label: "Aider", icon: "terminal", lang: "bash",
    note: "Aider با پیشوند openai/ هر مدل سازگار با OpenAI را می‌پذیرد؛ پس شناسه گره بعد از آن می‌آید.",
    code: (base, key) => `export OPENAI_API_BASE=${base}/v1
export OPENAI_API_KEY=${key}
aider --model openai/anthropic/claude-sonnet-5.5`,
  },
  {
    id: "langchain", label: "LangChain", icon: "workflow", lang: "python",
    note: "ChatOpenAI و OpenAIEmbeddings با base_url گره؛ ابزارها، استریم و structured output کار می‌کنند.",
    code: (base, key) => `from langchain_openai import ChatOpenAI, OpenAIEmbeddings

llm = ChatOpenAI(model="google/gemini-3.7-flash", base_url="${base}/v1", api_key="${key}")
print(llm.invoke("سلام!").content)

emb = OpenAIEmbeddings(model="openai/text-embedding-3-small", base_url="${base}/v1", api_key="${key}")
print(len(emb.embed_query("گره")))`,
  },
  {
    id: "openrouter", label: "از OpenRouter", icon: "refresh-cw", lang: "python",
    note: "اگر برنامه‌تان برای OpenRouter نوشته شده، فقط آدرس و کلید را عوض کنید؛ شناسه مدل‌ها دقیقاً همان شناسه‌های OpenRouter است.",
    code: (base, key) => `# قبل:  base_url="https://openrouter.ai/api/v1", api_key="sk-or-…"
# بعد:
from openai import OpenAI

client = OpenAI(base_url="${base}/v1", api_key="${key}")
r = client.chat.completions.create(model="anthropic/claude-opus-5.5", messages=[{"role": "user", "content": "سلام!"}])`,
  },
  {
    id: "curl", label: "cURL", icon: "terminal", lang: "bash",
    note: "ساده‌ترین تست از ترمینال.",
    code: (base, key) => `curl ${base}/v1/chat/completions \\
  -H "Authorization: Bearer ${key}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"openai/gpt-5.6-luna","messages":[{"role":"user","content":"سلام!"}]}'`,
  },
];

export const AI_ENDPOINTS: [string, string, string][] = [
  ["POST", "/v1/chat/completions", "OpenAI Chat Completions (استریم، ابزار، تصویر، JSON mode)"],
  ["POST", "/v1/responses", "OpenAI Responses — برای Codex؛ بدون حالت ذخیره‌شده (store)"],
  ["POST", "/v1/messages", "Anthropic Messages — برای Claude Code و SDK رسمی Anthropic"],
  ["POST", "/v1/messages/count_tokens", "شمارش تقریبی توکن ورودی (Anthropic)"],
  ["POST", "/v1beta/models/{model}:generateContent", "Google Gemini (و ‎:streamGenerateContent?alt=sse)"],
  ["POST", "/v1/embeddings", "بردار Embedding متن (OpenAI)؛ هزینه به ازای توکن ورودی"],
  ["POST", "/v1/images/generations", "ساخت تصویر؛ هزینه به ازای هر تصویر"],
  ["POST", "/v1/images/edits", "ویرایش تصویر (multipart/form-data)"],
  ["POST", "/v1/audio/speech", "تبدیل متن به گفتار؛ هزینه به ازای نویسه"],
  ["POST", "/v1/audio/transcriptions", "تبدیل گفتار به متن (multipart/form-data)؛ هزینه به ازای دقیقه"],
  ["POST", "/v1/rerank", "مرتب‌سازی اسناد بر اساس ارتباط با پرسش؛ هزینه به ازای هر ۱۰۰۰ جست‌وجو"],
  ["POST", "/kb/{id}/query", "جست‌وجوی معنایی در پایگاه دانش (RAG) شما"],
  ["GET", "/v1/models", "فهرست مدل‌ها با نوع و واحد قیمت (با هدر anthropic-version به شکل Anthropic)"],
  ["GET", "/v1beta/models", "فهرست مدل‌ها به شکل Gemini"],
];

export const AI_FEATURES: [string, string, string][] = [
  ["layers", "همه مدل‌های OpenRouter با یک کلید", "صدها مدل Claude، GPT، Gemini، DeepSeek، Qwen، Llama، Grok، Mistral و دیگران؛ بدون حساب خارجی، کارت ارزی یا VPN."],
  ["tag", "قیمت OpenRouter، پرداخت تومانی", "قیمت هر مدل همان قیمت OpenRouter است که با نرخ ثابت دلار به تومان تبدیل می‌شود؛ هزینه هر درخواست بر اساس مصرف از کیف پول کم می‌شود."],
  ["plug", "سازگار با هر ابزار", "فرمت‌های OpenAI، Anthropic و Gemini روی یک آدرس؛ Claude Code، Codex، Cursor، Cline، Continue و n8n بدون تغییر کد."],
  ["shield-check", "کنترل کامل هزینه", "برای هر کلید سقف روزانه و ماهانه، مدل‌های مجاز، IP مجاز و تعداد درخواست در دقیقه تعیین کنید."],
  ["activity", "گزارش لحظه‌ای", "تک‌تک درخواست‌ها با کلید، مدل، توکن، هزینه، تأخیر و دلیل پایان؛ داشبورد روزانه، مدل و کلید با خروجی CSV."],
  ["sparkles", "Embedding، تصویر و صوت", "‎/v1/embeddings، ساخت و ویرایش تصویر، تبدیل متن و گفتار و Rerank با همان کلید و پرداخت تومانی."],
  ["book-open", "پایگاه دانش و چت", "فایل‌هایتان را بارگذاری کنید، در چت پنل با آن‌ها گفتگو کنید یا از API و MCP جست‌وجو کنید."],
  ["zap", "استریم، ابزار و استدلال", "پاسخ استریم (SSE)، فراخوانی ابزار، ورودی تصویر و PDF، خروجی JSON ساختاریافته، reasoning و جست‌وجوی وب (‎:online)."],
];

export const AI_FAQ: [string, string][] = [
  ["قیمت‌ها چطور محاسبه می‌شوند؟", "قیمت هر مدل همان قیمت OpenRouter به دلار است که با نرخ ثابت دلار گره به تومان تبدیل شده است. هزینه هر درخواست = (توکن ورودی × قیمت ورودی + توکن خروجی × قیمت خروجی) ÷ یک میلیون، به تومان. برای درخواست‌هایی که OpenRouter هزینه واقعی‌شان را جداگانه اعلام می‌کند (مثل کانتکست خیلی طولانی، جست‌وجوی وب، تصویر و صوت) همان هزینه واقعی ملاک است. درخواست‌های ناموفق هزینه‌ای ندارند."],
  ["شناسه مدل‌ها چیست؟", "دقیقاً همان شناسه‌های OpenRouter، مثل anthropic/claude-opus-5.5، openai/gpt-5.5 یا google/gemini-3.7-flash. فهرست کامل با قیمت در همین صفحه و در GET /v1/models است. شناسه‌های کوتاه قدیمی گره (مثل claude-opus-5.5) هم همچنان کار می‌کنند."],
  ["برنامه‌ام برای OpenRouter نوشته شده؛ چه باید بکنم؟", "فقط آدرس پایه را به آدرس گره و کلید را به کلید gk- خودتان تغییر دهید. شناسه مدل‌ها، فرمت درخواست و پاسخ، استریم، ابزارها و پسوند ‎:online همه مثل OpenRouter است."],
  ["چرا موقع ارسال درخواست مبلغی از کیف پول رزرو می‌شود؟", "برای جلوگیری از منفی شدن موجودی، پیش از ارسال حداکثر هزینه ممکن رزرو می‌شود و بلافاصله پس از پاسخ، مازاد آن برمی‌گردد. در گزارش فقط هزینه واقعی ثبت می‌شود."],
  ["با Claude Code و Codex کار می‌کند؟", "بله. Claude Code از مسیر ‎/v1/messages‎ (فرمت Anthropic) و Codex از ‎/v1/responses‎ استفاده می‌کند و هر دو کامل پشتیبانی می‌شوند؛ دستور راه‌اندازی در پنل و مستندات آمده است."],
  ["اطلاعات درخواست‌های من ذخیره می‌شود؟", "گره متن درخواست و پاسخ را به‌طور پیش‌فرض ذخیره نمی‌کند؛ فقط مدل، تعداد توکن، هزینه و زمان پاسخ برای گزارش و صورتحساب ۳۰ یا ۶۰ روز نگه داشته می‌شود. درخواست برای پاسخ‌گویی از طریق OpenRouter به سازنده مدل می‌رسد و تابع سیاست حریم خصوصی همان سازنده است."],
  ["کلیدم لو رفت؛ چه کنم؟", "از پنل › API هوش مصنوعی کلید را باطل کنید و کلید جدید بسازید. با تعیین سقف روزانه برای هر کلید، خسارت احتمالی همیشه محدود است."],
  ["محدودیت سرعت دارد؟", "به‌طور پیش‌فرض ۱۲۰ درخواست در دقیقه برای هر کلید؛ تا ۶۰۰ درخواست قابل تنظیم است. برای نیاز بیشتر تیکت بزنید."],
];

export type DocModel = { id: string; name: string; kind: string; inPrice: number; outPrice: number; unitPrice: number; context: number };

export function aiDocs(base: string, models: DocModel[], usdRate: number) {
  const t = (n: number) => n.toLocaleString("fa-IR");
  const snip = (id: string) => { const s = AI_SNIPPETS.find((x) => x.id === id)!; return s.note + "\n\n```" + s.lang + "\n" + s.code(base, "gk-YOUR-KEY") + "\n```"; };
  const chat = models.filter((m) => m.kind === "chat");
  const count = (k: string) => t(models.filter((m) => m.kind === k).length);
  // a worked example at the live rate: $3 in / $15 out per 1M tokens
  const exIn = 3 * usdRate, exOut = 15 * usdRate, exCost = Math.ceil((2000 * exIn + 500 * exOut) / 1e6);
  return `API هوش مصنوعی گره روی **OpenRouter** ساخته شده است: همه مدل‌هایی که OpenRouter ارائه می‌دهد (${t(models.length)} مدل؛ ${count("chat")} مدل گفتگو، ${count("embedding")} Embedding، ${count("image")} تصویر، ${count("tts")} متن به گفتار، ${count("stt")} گفتار به متن و ${count("rerank")} Rerank) را با **یک کلید گره** و **پرداخت تومانی** صدا می‌زنید؛ بدون حساب خارجی، کارت ارزی یا VPN.

همان API رسمی هر سازنده را روی آدرس گره صدا بزنید: OpenAI، Anthropic یا Gemini. گره درخواست را به OpenRouter می‌رساند، پاسخ را در **همان فرمتی که فرستاده‌اید** برمی‌گرداند و هزینه را به تومان از کیف پول کم می‌کند.

## شروع سریع در چهار قدم

1. در گره [ثبت‌نام](/auth) کنید و [کیف پول](/panel/billing) را شارژ کنید؛ حداقل خریدی وجود ندارد.
2. در [پنل › API هوش مصنوعی › کلیدها](/panel/ai) یک کلید بسازید. کلید با \`gk-\` شروع می‌شود و **فقط یک بار** نمایش داده می‌شود؛ همان لحظه کپی کنید. برای امنیت سقف هزینه روزانه بگذارید.
3. مدل را از [فهرست مدل‌ها](/ai-api#pricing) انتخاب کنید و شناسه‌اش را کپی کنید (مثلاً \`anthropic/claude-sonnet-5.5\`).
4. در برنامه یا ابزارتان آدرس پایه را به \`${base}\` تغییر دهید و کلید گره را بگذارید. اولین درخواست:

\`\`\`bash
curl ${base}/v1/chat/completions \\
  -H "Authorization: Bearer gk-YOUR-KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"openai/gpt-5.6-luna","messages":[{"role":"user","content":"سلام! خودت را معرفی کن."}]}'
\`\`\`

## نشانی پایه

\`\`\`
${base}
\`\`\`

| کتابخانه یا ابزار | آدرسی که وارد می‌کنید |
|---|---|
| OpenAI SDK، LangChain، Cursor، n8n، Cline و هر ابزار «OpenAI Compatible» | \`${base}/v1\` |
| Anthropic SDK و Claude Code | \`${base}\` |
| Google Gemini SDK | \`${base}\` |

## احراز هویت

کلید را به یکی از این روش‌ها بفرستید (هر SDK روش خودش را خودکار به‌کار می‌برد):

| روش | نمونه |
|---|---|
| هدر Authorization | \`Authorization: Bearer gk-…\` |
| هدر Anthropic | \`x-api-key: gk-…\` |
| هدر Gemini | \`x-goog-api-key: gk-…\` |
| پارامتر Gemini | \`?key=gk-…\` |

کلید را فقط در سرور یا متغیر محیطی نگه دارید و هرگز در کد سمت مرورگر، اپ موبایل یا مخزن عمومی قرار ندهید. اگر لو رفت، از پنل باطلش کنید و کلید تازه بسازید.

## شناسه مدل‌ها

شناسه هر مدل **دقیقاً همان شناسه OpenRouter** است: نام سازنده، یک \`/\` و نام مدل.

| سازنده | نمونه شناسه |
|---|---|
| Anthropic | \`anthropic/claude-opus-5.5\`، \`anthropic/claude-sonnet-5.5\`، \`anthropic/claude-haiku-5.5\` |
| OpenAI | \`openai/gpt-5.5\`، \`openai/gpt-5.6-luna\` |
| Google | \`google/gemini-3.7-flash\` |
| DeepSeek | \`deepseek/deepseek-v4-flash-0731\` |
| xAI | \`x-ai/grok-4.6\` |
| Qwen | \`qwen/qwen3.8-27b\` |

- فهرست کامل همراه با قیمت تومانی در [صفحه مدل‌ها](/ai-api#pricing)، در [پنل › مدل‌ها و قیمت](/panel/ai) و از طریق \`GET ${base}/v1/models\` در دسترس است. پاسخ این مسیر برای هر مدل \`kind\` (نوع)، \`context_length\`، \`vision\`، \`tools\` و \`pricing\` (به تومان) دارد.
- شناسه‌های کوتاه قدیمی گره (مثل \`claude-opus-5.5\` یا \`gpt-5.5\`) همچنان کار می‌کنند و به همان مدل OpenRouter می‌رسند؛ برای پروژه‌های تازه شناسه کامل را به‌کار ببرید.
- پسوند \`:online\` (مثلاً \`openai/gpt-5.5:online\`) جست‌وجوی وب را برای همان درخواست روشن می‌کند.
- فهرست مدل‌ها هر چند ساعت یک بار با OpenRouter همگام می‌شود؛ مدل‌های تازه خودکار اضافه و مدل‌هایی که OpenRouter کنار می‌گذارد غیرفعال می‌شوند.

## قیمت‌گذاری

قیمت هر مدل **همان قیمت OpenRouter** است که با **دلار ${t(usdRate)} تومانی** به تومان تبدیل شده است:

\`\`\`
قیمت تومانی = قیمت OpenRouter به دلار × ${t(usdRate)}
\`\`\`

| نوع مدل | واحد قیمت |
|---|---|
| گفتگو | یک میلیون توکن ورودی و یک میلیون توکن خروجی (جدا) |
| Embedding | یک میلیون توکن ورودی |
| تصویر | هر تصویر |
| متن به گفتار | یک میلیون نویسه |
| گفتار به متن | هر دقیقه صوت |
| Rerank | هر ۱۰۰۰ جست‌وجو |

**یک مثال:** مدلی که در OpenRouter ۳ دلار برای هر میلیون توکن ورودی و ۱۵ دلار برای هر میلیون توکن خروجی است، در گره ${t(exIn)} و ${t(exOut)} تومان می‌شود. درخواستی با ۲٬۰۰۰ توکن ورودی و ۵۰۰ توکن خروجی:

\`\`\`
(2000 × ${exIn} + 500 × ${exOut}) ÷ 1,000,000 ≈ ${exCost} تومان
\`\`\`

- هزینه هر درخواست = (توکن ورودی × قیمت ورودی + توکن خروجی × قیمت خروجی) ÷ ۱٬۰۰۰٬۰۰۰، به تومان و رو به بالا.
- توکن‌های استدلال (reasoning) جزو توکن خروجی حساب می‌شوند.
- برای درخواست‌هایی که هزینه واقعی‌شان در OpenRouter بیشتر از قیمت فهرست است (کانتکست بسیار طولانی با قیمت پلکانی، جست‌وجوی وب، ابزارهای سمت سرور)، همان هزینه واقعی OpenRouter با همان نرخ دلار ملاک است. برای تصویر، صوت، Embedding و Rerank هم هر جا OpenRouter هزینه واقعی را اعلام کند، همان مبنای صورتحساب است.
- پیش از ارسال، حداکثر هزینه ممکن (بر اساس \`max_tokens\`) از کیف پول **رزرو** و بلافاصله پس از پاسخ، مازاد آن برگردانده می‌شود. اگر \`max_tokens\` نفرستید ۸٬۱۹۲ در نظر گرفته می‌شود؛ با کم کردن آن، رزرو کمتری لازم است.
- درخواست ناموفق (خطای سرویس‌دهنده) هیچ هزینه‌ای ندارد.
- هر پاسخ موفق هدر \`x-gereh-charged-toman\` (هزینه به تومان) و \`x-gereh-request-id\` (شناسه پیگیری) دارد.
- مصرف هر ۱۰ دقیقه در یک تراکنش «مصرف» در صورتحساب جمع می‌شود و جزئیات هر درخواست در [پنل › گزارش درخواست‌ها](/panel/ai) هست.

## مسیرها

| متد | مسیر | توضیح |
|---|---|---|
${AI_ENDPOINTS.map(([m, p, d]) => "| " + m + " | `" + p + "` | " + d + " |").join("\n")}

## اتصال ابزارها

### Claude Code

${snip("claude-code")}

### Codex CLI

${snip("codex")}

### Cursor

${snip("cursor")}

### Cline

${snip("cline")}

### Continue

${snip("continue")}

### Aider

${snip("aider")}

### n8n

${snip("n8n")}

### Open WebUI

${snip("openwebui")}

## کتابخانه‌ها

### OpenAI SDK (Python)

${snip("openai")}

### OpenAI SDK (JavaScript)

${snip("openai-js")}

### Anthropic SDK

${snip("anthropic")}

### Gemini SDK

${snip("gemini")}

### Vercel AI SDK

${snip("vercel-ai")}

### LangChain

${snip("langchain")}

### کوچ از OpenRouter

${snip("openrouter")}

### cURL

${snip("curl")}

## استریم

در همه فرمت‌ها استریم پشتیبانی می‌شود: \`"stream": true\` در OpenAI و Anthropic و مسیر \`:streamGenerateContent?alt=sse\` در Gemini. رویدادها دقیقاً با قالب رسمی هر سازنده ارسال می‌شوند، پس SDKها و ابزارها بدون تغییر کار می‌کنند. در OpenAI Chat برای دریافت مصرف توکن در انتهای استریم \`"stream_options": {"include_usage": true}\` بفرستید.

\`\`\`python
stream = client.chat.completions.create(
    model="anthropic/claude-sonnet-5.5",
    messages=[{"role": "user", "content": "یک داستان کوتاه بنویس"}],
    stream=True,
)
for chunk in stream:
    print(chunk.choices[0].delta.content or "", end="", flush=True)
\`\`\`

## فراخوانی ابزار (Function calling)

مدل‌هایی که در فهرست با «ابزار» مشخص شده‌اند (فیلد \`tools: true\` در ‎/v1/models) فراخوانی ابزار را پشتیبانی می‌کنند. ابزار را با فرمت OpenAI یا Anthropic تعریف کنید:

\`\`\`python
tools = [{
    "type": "function",
    "function": {
        "name": "get_weather",
        "description": "آب‌وهوای یک شهر",
        "parameters": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]},
    },
}]
r = client.chat.completions.create(model="openai/gpt-5.5", messages=[{"role": "user", "content": "هوای تهران؟"}], tools=tools)
print(r.choices[0].message.tool_calls)
\`\`\`

## ورودی تصویر و فایل

مدل‌های دارای «ورودی تصویر» (\`vision: true\`) تصویر را به شکل نشانی یا data URL می‌پذیرند:

\`\`\`python
r = client.chat.completions.create(
    model="google/gemini-3.7-flash",
    messages=[{"role": "user", "content": [
        {"type": "text", "text": "در این تصویر چه می‌بینی؟"},
        {"type": "image_url", "image_url": {"url": "https://example.com/photo.jpg"}},
    ]}],
)
\`\`\`

## خروجی JSON ساختاریافته

\`\`\`python
r = client.chat.completions.create(
    model="openai/gpt-5.5",
    messages=[{"role": "user", "content": "نام و سن را از این جمله درآور: «سارا ۲۸ ساله است»"}],
    response_format={"type": "json_schema", "json_schema": {"name": "person", "strict": True, "schema": {
        "type": "object", "properties": {"name": {"type": "string"}, "age": {"type": "integer"}}, "required": ["name", "age"], "additionalProperties": False}}},
)
\`\`\`

## استدلال (Reasoning)

برای مدل‌های استدلالی میزان تفکر را با \`reasoning\` (یا \`reasoning_effort\` در فرمت OpenAI) تعیین کنید؛ توکن‌های استدلال جزو خروجی حساب می‌شوند:

\`\`\`json
{"model": "anthropic/claude-opus-5.5", "messages": [...], "reasoning": {"effort": "high"}}
\`\`\`

## جست‌وجوی وب و مسیریابی

- با افزودن \`:online\` به شناسه مدل گفتگو (مثلاً \`openai/gpt-5.5:online\`) مدل پیش از پاسخ در وب جست‌وجو می‌کند. هزینه جست‌وجو طبق قیمت OpenRouter به هزینه درخواست اضافه می‌شود.
- برای هر کلید می‌توانید **اولویت مسیریابی** را در پنل انتخاب کنید: ارزان‌ترین، بیشترین سرعت تولید یا کمترین تأخیر. این ترجیح به‌صورت \`provider.sort\` به OpenRouter فرستاده می‌شود و OpenRouter از میان ارائه‌دهندگان همان مدل، مناسب‌ترین را انتخاب می‌کند.
- اگر ارائه‌دهنده‌ای از دسترس خارج شود، OpenRouter خودکار سراغ ارائه‌دهنده دیگرِ همان مدل می‌رود.
- فهرست جایگزین (\`models\`) و \`route\` پذیرفته نمی‌شوند، تا هر درخواست دقیقاً با قیمت مدلی که خواسته‌اید حساب شود.

## Embedding، تصویر، صوت و Rerank

هر مدل یک **نوع** دارد که در \`GET /v1/models\` (فیلد \`kind\` و \`pricing\`) آمده است و فقط روی مسیر همان نوع پذیرفته می‌شود:

| نوع | مسیر | نمونه مدل |
|---|---|---|
| گفتگو | \`/v1/chat/completions\`، \`/v1/responses\`، \`/v1/messages\` | \`anthropic/claude-sonnet-5.5\` |
| Embedding | \`/v1/embeddings\` | \`openai/text-embedding-3-small\` |
| تصویر | \`/v1/images/generations\`، \`/v1/images/edits\` | \`openai/gpt-image-2\`، \`black-forest-labs/flux.2-pro\` |
| متن به گفتار | \`/v1/audio/speech\` | \`elevenlabs/eleven-v4-turbo\` |
| گفتار به متن | \`/v1/audio/transcriptions\` | \`openai/whisper-1\` |
| Rerank | \`/v1/rerank\` | \`cohere/rerank-v3.5\` |

\`\`\`bash
# Embedding
curl ${base}/v1/embeddings -H "Authorization: Bearer gk-YOUR-KEY" -H "Content-Type: application/json" \\
  -d '{"model":"openai/text-embedding-3-small","input":["سلام","درود"]}'

# ساخت تصویر
curl ${base}/v1/images/generations -H "Authorization: Bearer gk-YOUR-KEY" -H "Content-Type: application/json" \\
  -d '{"model":"openai/gpt-image-2","prompt":"یک گربه ایرانی روی فرش، نقاشی آبرنگ","n":1}'

# ویرایش تصویر (multipart)
curl ${base}/v1/images/edits -H "Authorization: Bearer gk-YOUR-KEY" \\
  -F model=openai/gpt-image-2 -F image=@photo.png -F prompt="پس‌زمینه را آسمان شب کن"

# متن به گفتار (پاسخ: فایل صوتی؛ voice ویژه هر مدل است)
curl ${base}/v1/audio/speech -H "Authorization: Bearer gk-YOUR-KEY" -H "Content-Type: application/json" \\
  -d '{"model":"elevenlabs/eleven-v4-turbo","input":"سلام، به گره خوش آمدید.","voice":"<voice-id>"}' -o hello.mp3

# گفتار به متن
curl ${base}/v1/audio/transcriptions -H "Authorization: Bearer gk-YOUR-KEY" \\
  -F model=openai/whisper-1 -F file=@voice.mp3 -F response_format=verbose_json

# Rerank
curl ${base}/v1/rerank -H "Authorization: Bearer gk-YOUR-KEY" -H "Content-Type: application/json" \\
  -d '{"model":"cohere/rerank-v3.5","query":"بازگشت وجه","documents":["شرایط بازگشت وجه…","ساعات کاری…"],"top_n":1}'
\`\`\`

## پایگاه دانش (RAG)

در [پنل › API هوش مصنوعی › پایگاه دانش](/panel/ai) پایگاه بسازید و فایل txt، md، csv، json، html یا pdf متنی بارگذاری کنید؛ متن قطعه‌بندی و با مدل Embedding انتخابی بردار می‌شود (هزینه مانند Embedding). سپس:

\`\`\`bash
curl ${base}/kb/KB_ID/query -H "Authorization: Bearer gk-YOUR-KEY" -H "Content-Type: application/json" \\
  -d '{"query":"شرایط بازگشت وجه چیست؟","top_k":5}'
\`\`\`

پاسخ فهرست قطعه‌های مرتبط با \`text\`، \`score\` (شباهت کسینوسی)، \`document\` و \`chunk\` است. در «چت» پنل هم می‌توانید پایگاه دانش را برای یک گفتگو انتخاب کنید. ابزارهای \`list_knowledge_bases\` و \`query_knowledge_base\` در [سرور MCP](/docs/mcp) هم در دسترس‌اند.

## محدودیت‌ها و امنیت

- برای هر کلید می‌توانید سقف هزینه روزانه و ماهانه، فهرست مدل‌های مجاز، IPهای مجاز، تعداد درخواست در دقیقه (پیش‌فرض ۱۲۰، حداکثر ۶۰۰) و تاریخ انقضا تعیین کنید و آن را موقتاً غیرفعال کنید.
- کلیدها را می‌توانید در **پروژه** گروه‌بندی کنید و برای هر پروژه سقف هزینه ماهانه بگذارید.
- برای کم شدن موجودی کیف پول از یک حد، هشدار تنظیم کنید.
- حداکثر حجم هر درخواست ۱۶ مگابایت است.
- در Responses API حالت ذخیره سمت سرور (\`previous_response_id\`، \`background\`، \`conversation\`) پشتیبانی نمی‌شود؛ تاریخچه را در \`input\` بفرستید. Codex به‌طور پیش‌فرض همین کار را می‌کند.
- متن درخواست‌ها و پاسخ‌ها به‌طور پیش‌فرض در گره ذخیره نمی‌شود؛ فقط کلید، مدل، وضعیت، توکن، هزینه، زمان پاسخ و دلیل پایان در گزارش می‌ماند (۳۰ یا ۶۰ روز). ثبت متن برای اشکال‌زدایی اختیاری است و در تنظیمات روشن می‌شود. درخواست برای پاسخ‌گویی از طریق OpenRouter به ارائه‌دهنده مدل می‌رسد.

## کدهای خطا

| HTTP | کد | معنی |
|---|---|---|
| 400 | \`invalid_request\` | بدنه یا پارامترها نادرست است (پیام مدل هم در متن خطا می‌آید) |
| 400 | \`wrong_model_kind\` | مدل برای این مسیر نیست (مثلاً مدل گفتگو روی ‎/v1/embeddings) |
| 401 | \`invalid_api_key\` / \`key_expired\` | کلید نامعتبر یا منقضی |
| 402 | \`insufficient_balance\` | موجودی کیف پول کافی نیست |
| 402 | \`key_budget_exceeded\` | سقف روزانه یا ماهانه کلید پر شده |
| 402 | \`project_budget_exceeded\` | سقف ماهانه پروژه کلید پر شده |
| 403 | \`ip_not_allowed\` | درخواست از IP مجاز کلید نیامده است |
| 403 | \`key_disabled\` / \`model_not_allowed\` | کلید باطل شده یا مدل برای این کلید مجاز نیست |
| 404 | \`model_not_found\` | مدل وجود ندارد یا غیرفعال است؛ شناسه را از ‎/v1/models بردارید |
| 429 | \`rate_limit_exceeded\` | سقف درخواست در دقیقه کلید |
| 429 | \`upstream_rate_limited\` | ظرفیت لحظه‌ای مدل پر است؛ چند ثانیه بعد دوباره تلاش کنید |
| 502 | \`upstream_error\` / \`upstream_unavailable\` | خطای سرویس‌دهنده مدل؛ هزینه‌ای کم نمی‌شود |

قالب بدنه خطا با فرمت درخواست یکی است (OpenAI، Anthropic یا Gemini) تا SDKها خطا را درست نمایش دهند.

## مدل‌های پرکاربرد

قیمت‌ها به تومان و به ازای یک میلیون توکن است. فهرست کامل ${t(models.length)} مدل، با جست‌وجو و فیلتر، در [صفحه مدل‌ها و قیمت](/ai-api#pricing) است.

| مدل | شناسه | ورودی | خروجی | کانتکست |
|---|---|---|---|---|
${chat.slice(0, 30).map((m) => "| " + m.name + " | `" + m.id + "` | " + t(m.inPrice) + " | " + t(m.outPrice) + " | " + t(Math.round(m.context / 1000)) + "K |").join("\n")}
`;
}
