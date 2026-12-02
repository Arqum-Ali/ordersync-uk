import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
export const runtime = 'nodejs';
const id=(v:unknown)=>typeof v==='string'&&/^\d{1,25}$/.test(v)?v:'';
async function account(accountId:string){
 const base=process.env.SUPABASE_URL,key=process.env.SUPABASE_SECRET_KEY;
 if(!base||!key) throw Error('Supabase configuration missing');
 const r=await fetch(`${base}/rest/v1/aliexpress_accounts?select=access_token,access_token_expires_at,connection_status&aliexpress_user_id=eq.${encodeURIComponent(accountId)}&limit=1`,{headers:{apikey:key,Authorization:`Bearer ${key}`},cache:'no-store'});
 if(!r.ok)throw Error('Account lookup failed');const a=(await r.json())[0];
 if(a?.connection_status!=='connected'||!a.access_token||(a.access_token_expires_at&&Date.now()>=Date.parse(a.access_token_expires_at)))throw Error('Account unavailable or expired');return a.access_token as string;
}
async function detail(orderId:string, token:string){
 const app_key=process.env.ALIEXPRESS_APP_KEY,secret=process.env.ALIEXPRESS_APP_SECRET;if(!app_key||!secret)throw Error('AliExpress configuration missing');
 const common={app_key,v:'2.0',timestamp:String(Date.now()),method:'aliexpress.trade.ds.order.get',format:'json',session:token,partner_id:'iop-sdk-java-20181207',sign_method:'sha256',simplify:'true'};
 const business={single_order_query:JSON.stringify({order_id:orderId})};const all:Record<string,string>={...common,...business};const sign=crypto.createHmac('sha256',secret).update(Object.keys(all).sort().map(k=>k+all[k]).join(''),'utf8').digest('hex').toUpperCase();
 const r=await fetch('https://api-sg.aliexpress.com/sync?'+new URLSearchParams({...common,sign}),{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8'},body:new URLSearchParams(business),cache:'no-store'});
 const raw=await r.text();const d=JSON.parse(raw.replace(/("(?:order_id|product_id|id|child_id)"\s*:\s*)(\d{16,})(?=\s*[,}])/g,'$1"$2"'));
 if(!r.ok||d.error_response)throw Error('Order details unavailable');const result=d.aliexpress_trade_ds_order_get_response?.result??d.result;if(!result||typeof result!=='object')throw Error('Order details unavailable');return result;
}
function children(r:any):any[]{const c=r?.child_order_list?.aeop_child_order_info??r?.child_order_list?.ae_child_order_info??r?.child_order_list;return Array.isArray(c)?c:c?.product_id?[c]:[];}
export async function POST(req:NextRequest){
 // Local development only. Add your existing application authentication before any public deployment.
 if(process.env.NODE_ENV==='production'||!['localhost','127.0.0.1','[::1]'].includes(req.nextUrl.hostname))return NextResponse.json({success:false,message:'Local development only'},{status:403});
 try{const b=await req.json();const accountId=id(b.accountId),productId=id(b.productId),addonId=id(b.addonId),quantity=Number(b.quantity);const ids=Array.isArray(b.orderIds)?b.orderIds.map(id):[];
 if(!accountId||!productId||!['1005013367794536','1005012432973680'].includes(addonId)||productId===addonId||!Number.isSafeInteger(quantity)||quantity<1||ids.length!==2||ids.some((x:string)=>!x)||new Set(ids).size!==2)return NextResponse.json({success:false,message:'Invalid verification input'},{status:400});
 const token=await account(accountId);const results=await Promise.all(ids.map(async(orderId:string)=>({orderId,result:await detail(orderId,token)})));
 const original=results.filter(x=>{const c=children(x.result);return c.length>0&&c.every(y=>String(y.product_id)===productId)&&c.reduce((n,y)=>n+Number(y.product_count),0)===quantity;});
 const addon=results.filter(x=>{const c=children(x.result);return c.length>0&&c.every(y=>String(y.product_id)===addonId)&&c.reduce((n,y)=>n+Number(y.product_count),0)===1;});
 if(original.length!==1||addon.length!==1||original[0].orderId===addon[0].orderId)throw Error('Product or quantity mapping ambiguous');
 const a=original[0].result.order_amount,t=String(a?.amount??''),currency=String(a?.currency_code??'').toUpperCase();if(!/^\d+(\.\d+)?$/.test(t)||!Number.isFinite(Number(t))||currency!=='GBP')throw Error('GBP order amount unavailable');
 return NextResponse.json({success:true,mappingVerified:true,originalOrderId:original[0].orderId,originalPrice:Number(t),priceCurrency:currency});
 }catch{return NextResponse.json({success:false,mappingVerified:false,message:'Read-only verification failed. Check account, order IDs, product and amount. Do not reorder.'},{status:409});}
}
