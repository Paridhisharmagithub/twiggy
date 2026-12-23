import React,{useEffect,useState} from "react";
import {createRoot} from "react-dom/client";
import "./styles.css";

type Message={role:"user"|"assistant";text:string};
type Cart={items:Array<{dishId:string;quantity:number;dish?:{name:string;price:number}}>;total:number};

const API="/api";

function App(){
  const [token,setToken]=useState("");
  const [messages,setMessages]=useState<Message[]>([{role:"assistant",text:"Hi! Tell me what you'd like to eat, and I'll build a safe cart for you."}]);
  const [input,setInput]=useState("");
  const [cart,setCart]=useState<Cart>({items:[],total:0});
  const [trace,setTrace]=useState<string[]>([]);
  const [profile]=useState({diet:"veg",allergens:["peanut"],city:"Bengaluru",budget:500,address:""});

  async function headers(){return {Authorization:`Bearer ${token}`,"Content-Type":"application/json"}}
  async function refreshCart(t=token){if(!t)return; const r=await fetch(`${API}/cart`,{headers:{Authorization:`Bearer ${t}`}}); if(r.ok)setCart(await r.json());}
  useEffect(()=>{
    (async()=>{
      const r=await fetch(`${API}/eval/token`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(profile)});
      const d=await r.json(); setToken(d.token); await refreshCart(d.token);
    })();
  },[]);

  async function send(e:React.FormEvent){
    e.preventDefault();
    const text=input.trim();
    if(!text||!token)return;
    setMessages(m=>[...m,{role:"user",text}]);
    setInput("");
    setTrace([]);
    const response=await fetch(`${API}/genie/chat`,{method:"POST",headers:await headers(),body:JSON.stringify({message:text})});
    const data=await response.json();
    if(!response.ok){
      setMessages(m=>[...m,{role:"assistant",text:data.detail?`${data.error}: ${data.detail.slice(0,300)}`:(data.error||"Genie could not complete the request.")}]);
      return;
    }
    setMessages(m=>[...m,{role:"assistant",text:data.reply||"(No response)"}]);
    setTrace((data.toolCalls||[]).map((call:{name:string,args?:unknown})=>`${call.name}${call.args?` — ${JSON.stringify(call.args).slice(0,120)}`:""}`));
    await refreshCart(token);
  }

  return <div className="app">
    <header><div className="brand">twiggy <b>genie</b></div><span>AI ordering</span></header>
    <main>
      <section className="chat">
        <div className="messages">{messages.map((m,i)=><div className={`message ${m.role}`} key={i}>{m.text}</div>)}</div>
        {trace.length>0&&<details className="trace" open><summary>Tool call trace</summary>{trace.map((t,i)=><div key={i}>{t}</div>)}</details>}
        <form onSubmit={send}><input value={input} onChange={e=>setInput(e.target.value)} placeholder="Ask for something delicious…" /><button disabled={!token}>Send</button></form>
      </section>
      <aside><h2>Live cart</h2>{cart.items.length?cart.items.map((i,index)=><div className="cart-row" key={index}><span>{i.quantity}× {i.dish?.name??i.dishId}</span><b>₹{(i.dish?.price??0)*i.quantity}</b></div>):<p className="empty">Your cart is empty</p>}<div className="total"><span>Total</span><b>₹{cart.total}</b></div></aside>
    </main>
  </div>
}

createRoot(document.getElementById("root")!).render(<App/>);
