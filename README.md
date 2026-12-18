# MediAssist AI — Medical Agentic Chatbot

An agentic medical education and triage assistant built with **FastAPI**, **LangGraph**, **Google Gemini**, **Pinecone**, and **Tavily**. It combines retrieval-augmented generation (RAG) over a local medical reference PDF, conditional live clinical web search, multimodal image analysis, voice transcription, and text-to-speech in a Modern Dark Clinical web interface.

> **Disclaimer:** MediAssist AI provides educational information only and is **not** a licensed clinician or a diagnostic tool. For severe symptoms (such as severe chest pain, stroke signs, severe breathing trouble, severe bleeding, unconsciousness, or suicidal intent), contact emergency services immediately.

---

## Architecture & Agent Workflow

The backend orchestrates each chat turn through a compiled LangGraph `StateGraph` (`app/agent.py`) backed by SQLite conversation checkpointing (`medical_memory.db`):

1. **`retrive`** — Queries the Pinecone vector index (`app/knowledge.py`) using Gemini embeddings (`gemini-embedding-001`, 1536 dimensions) for the user's question and any visual observation.
2. **`route`** — Routes to **`web`** if:
   - The question contains time-sensitive keywords (`latest`, `current`, `2026`, `guideline`, `updated`, `new treatment`), **or**
   - No knowledge-base results are returned, **or**
   - The top Pinecone similarity score is below `0.62`.
   Otherwise, it routes directly to **`answer`**.
3. **`web`** — Runs a Tavily web search (`TavilyClient.search`) for up-to-date clinical guidance when `TAVILY_API_KEY` is configured.
4. **`answer`** — Prompts Gemini (`gemini-3.5-flash-lite`) with the system safety prompt, recent chat history, visual observations, PDF excerpts, and external web results, citing `[PDF p.N]` or source URLs.

---

## Features

- **Hybrid RAG + Web Search**: Searches indexed excerpts from `data/Medical_book.pdf` (2002 Gale Encyclopedia, A–B) in Pinecone and automatically falls back to Tavily for current guidelines or uncovered topics.
- **Multimodal Image & Camera Support**: Upload PNG/JPEG/WEBP images (up to 5 MB) or capture photos directly from the browser camera; Gemini Vision extracts objective visual observations without asserting a diagnosis.
- **Voice Input & Read-Aloud**: Record audio in the browser (`/api/transcribe`) and listen to responses (`/api/speak` with browser `speechSynthesis` fallback).
- **Persistent Conversation Threads**: Tracks `X-Conversation-ID` across turns using `langgraph-checkpoint-sqlite` (`SqliteSaver`).
- **Modern Dark Clinical UI**: Responsive frontend (`templates/index.html`, `static/style.css`, `static/app.js`) with quick-prompt chips, tool-usage badges (`Knowledge Base`, `Tavily Web`, `Vision`), clickable source pills, and XSS-safe Markdown preview rendering.

---

## Project Structure

```text
Medical_Agentic_Chatbot/
├── app/
│   ├── __init__.py
│   ├── agent.py          # LangGraph StateGraph (retrive -> route -> web -> answer)
│   ├── config.py         # Pydantic BaseSettings & SSL cert configuration
│   ├── knowledge.py      # Gemini embeddings & Pinecone index/search helpers
│   └── main.py           # FastAPI app, auth, chat, vision, transcribe, speak endpoints
├── data/
│   └── Medical_book.pdf  # Reference medical PDF for Pinecone ingestion
├── static/
│   ├── app.js            # Chat client, Markdown preview, voice, camera & image upload
│   └── style.css         # Modern Dark Clinical theme styles
├── templates/
│   └── index.html        # Single-page UI template for MediAssist AI
├── ingest.py             # PyMuPDF chunker & Pinecone batch ingestion script
├── test.py               # Quick local script to invoke the LangGraph agent
├── pyproject.toml        # Project metadata & dependencies (Python >= 3.12)
├── requirements.txt      # Pip-compatible dependency list
└── uv.lock               # Locked dependency versions
```

---

## Prerequisites

- **Python 3.12+**
- API keys for:
  - **Google Gemini** (`GOOGLE_API_KEY`) — required for chat, embeddings, vision, transcription, and TTS
  - **Pinecone** (`PINECONE_API_KEY`) — required for the PDF vector knowledge base
  - **Tavily** (`TAVILY_API_KEY`) — optional, enables live clinical web search

---

## Setup & Installation

### 1. Install dependencies

Using `uv` (recommended):
```bash
uv sync
```

Or using `pip`:
```bash
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
# macOS/Linux:
# source .venv/bin/activate

pip install -r requirements.txt
```

### 2. Configure environment variables

Create a `.env` file in the project root:

```env
GOOGLE_API_KEY="your-google-api-key"
PINECONE_API_KEY="your-pinecone-api-key"
TAVILY_API_KEY="your-tavily-api-key"

# Optional overrides (defaults shown)
PINECONE_INDEX="medical-agent-chatbot"
GEMINI_CHAT_MODEL="gemini-3.5-flash-lite"
GEMINI_EMBED_MODEL="gemini-embedding-001"
GEMINI_VISION_MODEL="gemini-3.5-flash-lite"
API_TOKEN=""
ALLOWED_ORIGINS="http://localhost:8000,http://127.0.0.1:8000"
```

### 3. Ingest the medical PDF into Pinecone

Index `data/Medical_book.pdf` (chunks of 1100 characters with 100-character overlap, deduplicated by SHA-256 ID):

```bash
python ingest.py --pdf data/Medical_book.pdf
```

---

## Running the Application

Start the FastAPI server with Uvicorn:

```bash
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000) in your browser.

To test the LangGraph pipeline directly from the CLI:

```bash
python test.py
```

---

## API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Serves the MediAssist AI web interface (`templates/index.html`) |
| `GET` | `/api/health` | Returns backend status, key configuration state, and Tavily availability |
| `POST` | `/api/chat` | Runs the LangGraph agent (`message`, `history`, optional `image_data`, `X-Conversation-ID` header) |
| `POST` | `/api/transcribe` | Transcribes uploaded audio (`multipart/form-data`, max 10 MB) |
| `POST` | `/api/speak` | Synthesizes speech from response text (`text`, up to 3000 chars) |

If `API_TOKEN` is set in `.env`, pass `Authorization: Bearer <API_TOKEN>` in request headers (or enter it in the **API access token** drawer in the UI).
