import base64
import io
import secrets
from pathlib import Path
from fastapi import FastAPI, File, Form, Header, UploadFile, HTTPException
from fastapi.responses import HTMLResponse, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from uuid import uuid4
from app.config import settings
from app.agent import graph
from google import genai
from google.genai import types

ROOT=Path(__file__).resolve().parent.parent
app=FastAPI(title="Medical Agent Educational API",version="1.0.0")
app.add_middleware(CORSMiddleware,allow_origins=settings.allowed_origins.split(','),allow_credentials=False,allow_methods=["GET","POST"],allow_headers=["Authorization","Content-Type"])
app.mount("/static",StaticFiles(directory=ROOT/'static'),name="static")


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    history: list = Field(default_factory=list,max_length=10)
    image_data: str|None=None

def auth(authorization: str | None):
    if settings.api_token and not secrets.compare_digest(authorization or "", f"Bearer {settings.api_token}"):
        raise HTTPException(status_code=401, detail="Unauthorized")

def inspect_image(data):
    if not data:
        return ""
    try:
        header,payload=data.split(',',1)
        mime=header.split(';')[0].split(':')[1]
        raw=base64.b64decode(payload,validate=True)
        if mime not in ["image/png","image/jpeg","image/webp"] or len(raw)>5_000_000:
            raise ValueError("Only JPEG/PNG/WEBP under 5MB supported")
    except (ValueError,IndexError) as exc:
        raise HTTPException(status_code=400,detail=f"Invalid image: {exc}")
    client=genai.Client(api_key=settings.google_api_key,http_options=types.HttpOptions(timeout=45_000))
    response=client.models.generate_content(model=settings.gemini_vision_model,contents=["Describe only objectively visible medical-relevant features. Do not diagnose, estimate severity, or assert absence of illness. If image unclear, say so.",types.Part.from_bytes(data=raw,mime_type=mime)],config=types.GenerateContentConfig(max_output_tokens=300))

    return response.text or ""

@app.get('/',response_class=HTMLResponse)
def home():
    return (ROOT/'templates'/'index.html').read_text(encoding='utf-8')

@app.get('/api/health')
def health():
    return {"status":"ok",'configured':bool(settings.google_api_key and settings.pinecone_api_key),'tavily':bool(settings.tavily_api_key)}

@app.post('/api/chat')
def chat(payload: ChatRequest,authorization: str | None = Header(None),
         conversation_id: str | None = Header(default=None, alias='X-Conversation-ID')):
    auth(authorization)
    if not settings.google_api_key or not settings.pinecone_api_key:
        raise HTTPException(status_code=503,detail="Set GOOGLE_API_KEY and PINECONE_API_KEY in .env to use this API")
    history=[x for x in payload.history if x.get('role') in ['user','assistant'] and isinstance(x.get('content'),str)][:10]

    thread_id=conversation_id or str(uuid4())
    config={"configurable": {"thread_id": thread_id}}
    try:
        observation=inspect_image(payload.image_data)
        state=graph.invoke({'question':payload.message,'history':history,'image_description':observation,'kb':[],'web':[],'answer':'','route':''},config=config)
        return {'answer':state['answer'],
                'sources':[{'type':'pdf','page':x['page'],'score':x['score']} for x in state['kb']]+[{'type':'web','url':x['url'],'title':x['title']} for x in state['web']],
                'tools':['pinecone']+(['tavily'] if state['route']=='web' and settings.tavily_api_key  else [])+(['vision'] if observation else []),
                'conversation_id':thread_id}

    except HTTPException as exc:
        raise
    except Exception as exc:
        print('Chat error:',repr(exc),flush=True)
        raise HTTPException(status_code=502,detail="AI service failed. Check server logs, credentials, Pinecone index, and connectivity.")

@app.post('/api/transcribe')
async def transcribe(file: UploadFile = File(...),authorization: str | None = Header(None)):
    auth(authorization)
    data=await file.read(10_000_001)
    if len(data)>10_000_000:
        raise HTTPException(status_code=413,detail="Audio exceeds 10 MB")
    
    try:
        
        client=genai.Client(api_key=settings.google_api_key)
        result=await client.aio.models.generate_content(model=settings.gemini_chat_model,contents=[types.Part.from_bytes(data=data, mime_type='audio/webm')])
        return {'text':result.text}
                                                                                                                

    except Exception as exc:
        print("Transcription error:", repr(exc), flush=True)
        raise HTTPException(502,'Speech transcription unavailable')

@app.post('/api/speak')
def speak(payload: dict,authorization: str | None = Header(None)):
    auth(authorization)
    text=str(payload.get('text',''))[:3000]
    if not text:
        raise HTTPException(status_code=400,detail="Missing text")

    try:
        tts_client=genai.Client(api_key=settings.google_api_key,http_options=types.HttpOptions(api_version='v1beta'))
        result=tts_client.models.generate_content(model="gemini-3.8-flash-lite-tts",contents=text,config=types.GenerateContentConfig(response_modalities=["AUDIO"],speech_config=types.SpeechConfig(voice_config=types.VoiceConfig(prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name="Kore")))))    
        audio=result.candidates[0].content.parts[0].inline_data.data
        return Response(content=audio,media_type='audio/mpeg')

    except Exception as exc:
        print("TTS error:", repr(exc), flush=True)
        raise HTTPException(502,'Text-to-speech unavailable')