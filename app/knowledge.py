
from functools import lru_cache
from pinecone import Pinecone, ServerlessSpec
from app.config import settings
from google import genai
import time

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
    # client,_=clients()
    # response=client.models.embed_content(model=settings.gemini_embed_model, contents=texts)
    # return [item.values for item in response.embeddings]
    client,_=clients()
    max_retries = 5
    for attempt in range(max_retries):
        try:
            response = client.models.embed_content(model=settings.gemini_embed_model, contents=texts,config={"output_dimensionality": 1536})
            return [item.values for item in response.embeddings]
        except Exception as e:
            if '429' in str(e) and attempt < max_retries - 1:
                wait = 2 ** attempt * 10   # 10s, 20s, 40s, 80s...
                print(f"Rate limited. Waiting {wait}s before retry {attempt+1}/{max_retries}...")
                time.sleep(wait)
            else:
                raise

def search_kb(query: str, top_k: int=5):
    index=ensure_index()
    vector=embed([query])[0]
    results=index.query(vector=vector, top_k=top_k, include_metadata=True)
    return [{'page':m.metadata.get('page'),'text':m.metadata.get('text',''), 'score':round(m.score,3),'source':'Gale Encyclopedia (2002)'} for m in results.matches]

