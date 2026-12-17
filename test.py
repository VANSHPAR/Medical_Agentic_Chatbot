from app.agent import graph

config={"configurable":{"thread_id":"user_123"}}

res=graph.invoke({
    "question":"What causes headaches?",
    "history":[],
    "image_description":"",
    "kb":[],
    "web":[],
    "answer":"",
    "route":""
},config=config)

print("Final_Result",res)