
from functools import lru_cache
from pinecone import Pinecone, ServerlessSpec
from app.config import settings
from google import genai

@lru_cache()
def clients():
    if not settings.pinecone_api_key or not settings.google_api_key:
        raise ValueError("Google Gemini and Pinecone API keys must be set in environment variables.")
    return genai.Client(api_key=settings.google_api_key),Pinecone(api_key=settings.pinecone_api_key)


def ensure_index():
    _, pc=clients()
    if not pc.has_index(settings.pinecone_index):
        pc.create_index(
            name=settings.pinecone_index,
            dimension=1536,
            metric="cosine",
           
            spec=ServerlessSpec(cloud='aws', region='us-east-1')
        )
    return pc.index(settings.pinecone_index)

def embed(texts: str):
    client,_=clients()
    response=client.models.embed_content(model=settings.gemini_embed_model, contents=texts)
    return [item.values for item in response.embeddings]
    
def search_kb(query: str, top_k: int=5):
    index=ensure_index()
    vector=embed([query])[0]
    results=index.query(vector=vector, top_k=top_k, include_metadata=True)
    return [{'page':m.metadata.get('page'),'text':m.metadata.get('text',''), 'score':round(m.score,3),'source':'Gale Encyclopedia (2002)'} for m in results.matches]

