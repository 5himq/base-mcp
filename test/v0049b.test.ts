import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseShopProfiles, allShopProfiles, findShopProfile, initialShopProfile, describeShopProfiles } from "../src/profiles.js";
import { maskPersonalInfo } from "../src/masking.js";
import { maskPiiDeep, scrubPiiText } from "../src/pii.js";
import { scrubApiDetail } from "../src/client.js";
import { acquireAuditLock } from "../src/dangerous.js";
import { WebhookEventCache, summarizeEvent } from "../src/webhook-receiver.js";
import { sendWebhook, classifyWebhookUrl } from "../src/webhook.js";
import { orderStateKey } from "../src/order-state.js";
import { parseScheduleConfig, Scheduler, runScheduledJob } from "../src/scheduler.js";
import { writeBudgetRefund } from "../src/budget.js";

describe("判定52B 候補558-579(担当分)",()=>{
  it("558 default単独定義でも起動でき、別ショップへ倒れない",()=>{
    const env={BASE_MCP_PROFILES:"default=BASE_MCP_TOKEN_SUB",BASE_MCP_TOKEN_SUB:"sub-token-value"};
    expect(initialShopProfile(env as any).tokenEnv).toBe("BASE_MCP_TOKEN_SUB");
    // 起動本体は入力EOFで終了する（トークン欠落エラーにならない）
    const run=execFileSync("node",["dist/index.js"],{encoding:"utf8",input:"",timeout:15000,
      env:{...process.env,BASE_ACCESS_TOKEN:"",BASE_MCP_PROFILES:"default=BASE_MCP_TOKEN_SUB",BASE_MCP_TOKEN_SUB:"sub-token-value"}});
    expect(run).toBeDefined();
    // defaultトークン欠落時はBASE_ACCESS_TOKENがあっても別ショップで起動しない
    expect(()=>execFileSync("node",["dist/index.js"],{encoding:"utf8",input:"",timeout:15000,
      env:{...process.env,BASE_ACCESS_TOKEN:"main-token",BASE_MCP_PROFILES:"default=BASE_MCP_TOKEN_MISSING_X"}})).toThrow();
  },20000);
  it("567 profiles衝突・空定義・接尾辞空",()=>{
    expect(()=>parseShopProfiles({BASE_MCP_PROFILES:",,,"})).toThrow(/空の定義/);
    expect(()=>parseShopProfiles({BASE_MCP_SHOPS:",,,"})).toThrow(/空の定義/);
    expect(()=>parseShopProfiles({BASE_MCP_PROFILES:"a=BASE_MCP_TOKEN_A,"})).toThrow(/空の定義/);
    expect(()=>parseShopProfiles({BASE_MCP_PROFILES:"a=BASE_MCP_TOKEN_"})).toThrow(/不正/);
    expect(()=>parseShopProfiles({BASE_MCP_PROFILES:"Main=BASE_MCP_TOKEN_A,main=BASE_MCP_TOKEN_B"})).toThrow(/重複/);
    expect(()=>parseShopProfiles({BASE_MCP_PROFILES:"default=BASE_MCP_TOKEN_A,Default=BASE_MCP_TOKEN_B"})).toThrow(/重複/);
    // implicit default衝突: main=BASE_ACCESS_TOKEN は二重に並ばずdefault実体になる
    const env={BASE_MCP_PROFILES:"main=BASE_ACCESS_TOKEN,sub=BASE_MCP_TOKEN_SUB"};
    expect(allShopProfiles(env).map(p=>p.name)).toEqual(["main","sub"]);
    expect(findShopProfile(env,"default")?.name).toBe("main");
    expect(initialShopProfile(env).name).toBe("main");
    expect(describeShopProfiles(env,"default").find(p=>p.name==="main")?.active).toBe(true);
  });
  it("562/563 masking/pii秘密キー・本人確認ID・自由文",()=>{
    const input={secret_key:"s2",auth:"s6",credential:"s7",credentials:{x:"s8"},token_value:"s9",bearer:"s10",
      session_id:"s11",cookie:"s12",otp:"s13",encryption_key:"s17",master_key:"s18",apikey_value:"s22",
      my_number:"123456789012",credit_card:"4111111111111111",card_number:"4111",bank_account:"1234567",
      passport:"X123",birth_date:"2000-01-01",date_of_birth:"2000-01-01",token_present:true,token_env:"BASE_ACCESS_TOKEN",name:"商品名"};
    for(const fn of [maskPersonalInfo,maskPiiDeep]){
      const m:any=fn(structuredClone(input)); const s=JSON.stringify(m);
      for(const v of ["s2","s6","s7","s8","s9","s10","s11","s12","s13","s17","s18","s22","123456789012","4111111111111111","X123","2000-01-01"])
        expect(s).not.toContain(v);
      expect(m.token_present).toBe(true); expect(m.token_env).toBe("BASE_ACCESS_TOKEN"); expect(m.name).toBe("商品名");
    }
    expect(scrubPiiText("card 4111-1111-1111-1111")).not.toContain("4111");
    expect(scrubPiiText("my 1234 5678 9012")).not.toContain("1234");
    expect(scrubPiiText("my 123456789012")).not.toContain("123456789012");
  });
  it("564 client detailラベル無コロン・秘密ラベル",()=>{
    for(const [input,leak] of [
      ["name is Yamada Taro","Yamada"],["氏名 山田太郎","山田"],["住所 東京都千代田区","千代田"],
      ["password: hunter2","hunter2"],["api_key=xyz123","xyz123"],["secret: abc123","abc123"],
      ["token abc123","abc123"],["氏名：山田 太郎、住所：東京都","山田"],
      ['{"password":"hunter2"}',"hunter2"],["my 1234 5678 9012","1234"],
    ] as const) expect(scrubApiDetail(input)).not.toContain(leak);
  });
  it("569 audit lock回収競合: stale回収・差し替え済みロックを消さない・release冪等",()=>{
    const dir=mkdtempSync(join(tmpdir(),"base-mcp-")); const lock=join(dir,"a.lock");
    writeFileSync(lock,"999999:deadtoken");
    const old=new Date(Date.now()-60_000); utimesSync(lock,old,old);
    const held=acquireAuditLock(lock,2000); // 死んだ所有者のstaleロックは回収できる
    expect(readFileSync(lock,"utf8")).toBe(held.token);
    // 自分のロックが新所有者へ差し替わっていたら release で消さない
    writeFileSync(lock,"12345:newowner");
    held.release(); held.release();
    expect(existsSync(lock)).toBe(true); expect(readFileSync(lock,"utf8")).toBe("12345:newowner");
    // 生きている所有者（自pid）の新鮮なロックは回収しない
    const lock2=join(dir,"b.lock"); writeFileSync(lock2,`${process.pid}:alive`);
    expect(()=>acquireAuditLock(lock2,150)).toThrow(/ロック/);
    expect(readFileSync(lock2,"utf8")).toBe(`${process.pid}:alive`);
  });
  it("570 webhook重複排除: キー順・event_id優先・墓標・ID型・長ID衝突",()=>{
    expect(summarizeEvent({type:"t",a:1,b:2}).id).toBe(summarizeEvent({b:2,a:1,type:"t"}).id);
    expect(summarizeEvent({type:"t",id:"obj1",event_id:"evt1"}).id).toBe(summarizeEvent({type:"t",event_id:"evt1"}).id);
    expect(summarizeEvent({type:"t",id:1}).id).toBe("t:1");
    expect(summarizeEvent({type:"t",id:"evt-1"}).id).toBe("t:evt-1"); // 文字列形式は従来互換
    const longType="a".repeat(100);
    expect(summarizeEvent({type:longType,id:"x".repeat(120)+"A"}).id)
      .not.toBe(summarizeEvent({type:longType,id:"x".repeat(120)+"B"}).id);
    const cache=new WebhookEventCache(2);
    expect(cache.add(summarizeEvent({type:"t",id:"1"}))).toBe(true);
    cache.add(summarizeEvent({type:"t",id:"2"})); cache.add(summarizeEvent({type:"t",id:"3"}));
    expect(cache.size).toBe(2);
    expect(cache.add(summarizeEvent({type:"t",id:"1"}))).toBe(false); // 追い出し後も重複
    const tiny=new WebhookEventCache(100,10);
    expect(tiny.add(summarizeEvent({type:"t",id:"big",data:"x".repeat(100)}))).toBe("too_large"); // 判定58 保存不可を明示
    expect(tiny.size).toBe(0); // 単体上限超は本体を残さない
    expect(tiny.add(summarizeEvent({type:"t",id:"big",data:"x".repeat(100)}))).toBe("too_large"); // 墓標でduplicate扱いにしない
  });
  it("570 webhook送信: 同時同一通知は相乗り・空本文拒否・パス厳密化",async()=>{
    process.env.BASE_MCP_WEBHOOK_URL="https://discord.com/api/webhooks/1/abc";
    let calls=0;
    const fetchFn=async()=>{calls++; await new Promise(r=>setTimeout(r,30)); return new Response("{}",{status:200});};
    const [a,b]=await Promise.all([sendWebhook("hello",fetchFn as any),sendWebhook("hello",fetchFn as any)]);
    expect(calls).toBe(1); expect(a).toEqual(b);
    await sendWebhook("hello",fetchFn as any); expect(calls).toBe(2); // 完了後の再送は通常どおり
    await expect(sendWebhook("  ",fetchFn as any)).rejects.toThrow(/空/);
    expect(()=>classifyWebhookUrl("https://discord.com/api/webhooks/1")).toThrow();
    expect(()=>classifyWebhookUrl("https://hooks.slack.com/services/T/B")).toThrow();
    delete process.env.BASE_MCP_WEBHOOK_URL;
  });
  it("571 order-state再照合キー拡張・平文PIIなし",()=>{
    const base:any={unique_key:"K",status:"ordered",customer:{mail_address:"a@example.com"},
      lines:[{id:1,item_id:1,amount:1,price:100,total:100,options:[{name:"名入れ",value:"A"}]}]};
    const k=orderStateKey(base);
    expect(k).toMatch(/^sha256:[0-9a-f]{64}$/); expect(k).not.toContain("a@example.com");
    for(const changed of [
      {...base,shop_memo:"x"},{...base,remark:"x"},{...base,tracking_number:"123"},
      {...base,shipping_fee:500},{...base,coupon:"C"},{...base,discount:100},
      {...base,customer_id:9},{...base,detail:{status:"dispatched"}},
      {...base,lines:[{...base.lines[0],total:999}]},
      {...base,lines:[{...base.lines[0],options:[{name:"名入れ",value:"B"}]}]},
      {...base,lines:[{...base.lines[0],shipping_fee:500}]},
    ]) expect(orderStateKey(changed)).not.toBe(k);
    expect(orderStateKey(structuredClone(base))).toBe(k);
  });
  it("559/577 scheduler設定・停止・二重start・クライアント解決",async()=>{
    expect(()=>parseScheduleConfig("[]")).toThrow(/空/);
    expect(()=>parseScheduleConfig('[{"name":"a","task":"low_stock_check","schedule":"daily:09:00","evil":1}]')).toThrow(/未知/);
    expect(()=>parseScheduleConfig('[{"name":"a\\nb","task":"low_stock_check","schedule":"daily:09:00"}]')).toThrow(/制御文字/);
    expect(()=>parseScheduleConfig('[{"name":"a","task":"low_stock_check","schedule":"daily:09:00","threshold":1000001}]')).toThrow(/threshold/);
    const fake:any={get:async()=>Array.from({length:100},()=>({stock:0})),post:async()=>({orders:[]})};
    const low=await runScheduledJob(fake,{name:"j",task:"low_stock_check",schedule:"daily:09:00"});
    expect(low.detail.truncated).toBe(1); expect(low.summary).toContain("途中集計");
    // provider解決・停止後は通知しない・二重startでタイマー増えない
    let resolved=0; const results:any[]=[];
    const sched=new Scheduler(()=>{resolved++;return fake;},[{name:"j",task:"low_stock_check",schedule:"interval:5m"}],
      (r)=>results.push(r));
    sched.start(); sched.start();
    expect((sched as any).timers.size).toBe(1);
    await sched.fire({name:"j",task:"low_stock_check",schedule:"interval:5m"});
    expect(resolved).toBe(1); expect(results).toHaveLength(1);
    sched.stop(); expect((sched as any).timers.size).toBe(0);
    await sched.fire({name:"j",task:"low_stock_check",schedule:"interval:5m"});
    expect(results).toHaveLength(1); // 停止後は結果通知しない
    sched.start(); expect((sched as any).timers.size).toBe(1); sched.stop();
  });
  it("574 protected IDを再掲しないエラーでも予算返却",()=>{
    expect(writeBudgetRefund("商品ID 123 は BASE_MCP_PROTECTED_ITEM_IDS で保護されているため実行しませんでした。",true)).toBe(true);
    expect(writeBudgetRefund("商品ID は保護されているため実行しませんでした。",true)).toBe(true);
    expect(writeBudgetRefund("保護されているため実行しませんでした。",true)).toBe(true);
    expect(writeBudgetRefund("カテゴリID は保護されているため実行しませんでした。",true)).toBe(true);
  });
});
