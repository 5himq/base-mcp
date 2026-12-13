/** #265: 実API注文形状(amounts/lines/delivery/customer.mail_address)をpractical系の正規形状へ変換。 */
import { customerHash } from "./pii.js";
export function normalizeOrder(o:any):any{
  if(!o||typeof o!=="object")return o;
  const lines=Array.isArray(o.lines)?o.lines:null;
  const items=Array.isArray(o.items)?o.items:lines?lines.map((l:any)=>({item_id:l.item_id,id:l.item_id,name:l.title??l.name??null,title:l.title??l.name??null,price:l.price,quantity:l.amount??l.quantity??1,count:l.amount??l.quantity??1,variation_name:l.variation??l.variation_name??null,status:l.status})):undefined;
  const mail=o.customer?.mail_address??o.customer?.email;
  const hash=o.customer_id_hash??(typeof mail==="string"&&mail.trim()?customerHash(mail):undefined);
  const active=(items??[]).filter((i:any)=>i.status!=="cancelled"&&Number(i.quantity??1)>0);
  return {...o,
    total:o.total??o.amounts?.total??o.total_price,
    subtotal:o.subtotal??o.amounts?.subtotal,
    shipping_fee:o.shipping_fee??o.amounts?.shipping_fee,
    item_count:o.item_count??(items?active.reduce((s:number,i:any)=>s+Number(i.quantity??1),0):undefined),
    ...(items?{items}:{}),
    dispatched:Boolean(o.delivery?.dispatched_at||o.dispatched_at||o.status==="dispatched"||o.dispatched), // #327 矛盾時は発送済み側へ調停
    dispatched_at:o.dispatched_at??o.delivery?.dispatched_at??null,
    ...(hash?{customer_id_hash:hash}:{})};
}
export const normalizeOrders=(os:any[])=>os.map(normalizeOrder);
