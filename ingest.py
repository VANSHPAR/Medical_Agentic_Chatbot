import argparse
import hashlib
from pathlib import Path
import fitz
from app.knowledge import embed, ensure_index
import time


def chunks(text,size=1100,overlap=100):
    """Split text into chunks of a specified size with overlap."""
    text=' '.join(text.split())
    step=size-overlap
    return [text[i:i+size] for i in range(0,len(text),step) if len(text[i:i+size])>80]


def flush_batch(index,batch):
    ids=[x[0] for x in batch]
    existing=index.fetch(ids=ids).vectors
    pending=[x for x in batch if x[0] not in existing]
    if not pending:
        return
    vectors=embed([x[1] for x in batch])
    index.upsert(vectors=[{'id':x[0],'values':v,'metadata':x[2]} for x,v in zip(pending,vectors)])
    time.sleep(5)

    
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--pdf',default='data/Medical_book.pdf')
    args=parser.parse_args()
    pdf=Path(args.pdf)

    if not pdf.exists():
        raise FileNotFoundError(f"PDF file {pdf} does not exist.")

    index=ensure_index()
    with fitz.open(pdf) as doc:
        batch=[]
        for page_number,page in enumerate(doc, start=1):
            for part,content in enumerate(chunks(page.get_text()), start=1):
                key=hashlib.sha256(f'{pdf.name}:{page_number}:{part}'.encode()).hexdigest()
                batch.append((key,content,{'page':page_number,'text':content,'file':pdf.name}))
                if len(batch)>=10:
                    flush_batch(index,batch)
                    batch=[]
            if page_number%50==0:
                print(f'Indexed pages:{page_number}/{len(doc)}',flush=True)
        if batch:
            flush_batch(index,batch)
    print('Ingestion complete.')  

if __name__=='__main__': main()                     