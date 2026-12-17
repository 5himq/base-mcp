/**
 * PII自動マスキングモード（#54、--mask-pii / BASE_MCP_MASK_PII=1|true）。
 *
 * 全ツール出力に対して
 *  1. 個人情報らしいキーの拡張集合を伏せる（#88: 数値・配列・
 *     キー大文字小文字・個人文脈での name / prefecture 等を含む）
 *  2. 自由文の中のメールアドレス・電話番号・郵便番号らしい文字列も伏せる
 * BASE_MCP_UNMASK があっても本モードが優先される（解除不可）。
 * 商品名・カテゴリ名など個人文脈外の name は伏せない。
 */
import { createHmac, randomBytes } from "node:crypto";
import { envFlag } from "./env.js";
import { maskPersonalInfo, normalizePersonalKey, isPersonalKeyNormalized, isContextKeyNormalized, PERSONAL_CONTEXT_KEYS, isPersonalContextRoot, isScalarPersonalRoot, uniqueOutKey, setOwnKey, scrubSecretText, FREE_EMAIL_RE } from "./masking.js"; // #664 キー判定共通化／判定77 メール判定・スカラー判定を統一

const PII_KEYS = new Set([
  "mail_address", "tel", "zip_code", "address", "address2",
  "first", "last", "first_kana", "last_kana", "remark",
  "customer_name", "buyer_name", "full_name", "name_kana", "customer_name_kana", "shipping_name_kana", "recipient_name_kana", "buyer_name_kana",
  "email", "e_mail", "mail", "phone", "phone_number", "mobile", "telephone",
  "postal_code", "zip", "prefecture", "city", "town", "street",
  "shipping_address", "billing_address", "recipient", "recipient_name",
  "name_first", "name_last", "first_name", "last_name", "email_address",
  "sei","mei","sei_kana","mei_kana","sender_name","receiver","addressee","addr1","addr2","pref","zip_code_first","zip_code_second","メール","生年月日","口座番号","氏","名","都道府県","市区町村","番地","jwt","access_key_id","verification_code", // #664
  "family_name","given_name","surname","firstname","lastname","fullname","payer_name","user_name","member_name","furigana","emailaddress","e_mail_address","氏名","住所","氏名カナ","フリガナ","郵便番号","電話番号","メールアドレス","宛名","お名前","名前カナ", // #420
  // 判定71: PIIモードでは居住地・建物系キーも単独で伏せる（通常モードは個人文脈のみ）
  "city_name","town_name","village","district","ward","chome","banchi","apartment","apartment_name","unit_number","floor_number",
]);

/** 判定77: PIIモードでは属性・位置キーもトップレベルで伏せる（個人文脈配下だけにしない）。
 * ただし商品・店舗文脈（item.weight/shop.latitude等）の仕様値は従来どおり保持する。 */
const PII_ATTRIBUTE_KEYS = new Set([
  "age","gender","sex","birth_year","occupation","job","employer","school","university",
  "weight","height","latitude","longitude","location","gps","coordinates",
]);
const PRODUCT_CONTEXT_ROOTS = new Set([
  "item","items","product","products","goods","merchandise","catalog","shop","store","shops","stores",
]);


const EMAIL_RE = FREE_EMAIL_RE; // 判定77 空白区切り・多段[dot]メールもmasking側と統一して伏せる
const PHONE_RE = /(?<!\d)\(0\d{1,4}\)\d{7,8}(?!\d)|(?<!\d)\+81\(0\)\d{1,3}[-\s./_・\u2010-\u2015\u2212ー]\d{1,4}[-\s./_・\u2010-\u2015\u2212ー]\d{3,4}(?!\d)|(?<!\d)\(0\d{1,4}\)[-\s./_・\u2010-\u2015\u2212ー]?\d{1,4}[-\s./_・\u2010-\u2015\u2212ー]\d{3,4}(?!\d)|(?<!\d)(?:\+?81[-\s./_・\u2010-\u2015\u2212ー][1-9]\d{0,3}|0\d{1,4})[-\s./_・\u2010-\u2015\u2212ー]\d{1,4}[-\s./_・\u2010-\u2015\u2212ー]\d{3,4}(?!\d)(?![-\s./_・\u2010-\u2015\u2212ー]\d)|(?<!\d)\+81[1-9]\d{8,9}(?!\d)|(?<!\d)81[5789]0\d{8}(?!\d)|(?<!\d)0[5789]0\d{8}(?!\d)|(?<!\d)0\d{9}(?!\d)|(?<!\d)\+\d{1,3}(?:[-\s./_・\u2010-\u2015\u2212ー]\d{1,4}){2,5}(?!\d)|(?<!\d)\+\d{10,15}(?!\d)|(?<!\d)0\d{2,3}\(\d{3,4}\)\d{3,4}(?!\d)|(?<!\d)00\d{1,3}(?:[-\s./_・\u2010-\u2015\u2212ー]\d{1,4}){2,5}(?!\d)|(?<!\d)\(\+\d{1,3}\)[-\s./_・\u2010-\u2015\u2212ー]?\d{1,4}(?:[-\s./_・\u2010-\u2015\u2212ー]\d{1,4}){1,4}(?!\d)|(?<!\d)\+\d{1,3}\(0\)[-\s./_・\u2010-\u2015\u2212ー]?\d{1,4}(?:[-\s./_・\u2010-\u2015\u2212ー]\d{1,4}){1,4}(?!\d)/g; // 判定79-84 国際電話の区切り文字を国内系と統一（候補1762）／判定74 国際電話00/+国番号(0)形式 // #718 Unicodeハイフン・81始まり // #466 ドット区切り // 判定62 +81(0)・スラッシュ/アンダースコア区切り // 海外電話も全体で伏せる
const POSTAL_RE = /〒\s?\d{3}[-ー\s]?\d{4}(?!\d)|(?<!\d)\d{3}[-ー]\d{4}(?!\d)/g; // #718 〒100 0001／判定71 〒123ー4567

/** 自由文中のPIIらしい文字列を伏せる。 */
export function scrubPiiText(text: string): string {
  const jaLabel = "氏名|名前|住所|口座番号|口座名義|銀行口座|口座|電話番号|メールアドレス|生年月日|誕生日|マイナンバー|郵便番号|宛名|お届け先|購入者名|購入者|受取人名|受取人|年齢|性別|職業|年収|血液型|健康状態|障害|妊娠|婚姻|宗教|国籍|出身地|学歴|勤務先|学校名|出身校|家族構成|世帯人数|配偶者名|配偶者|本籍地|緊急連絡先氏名|緊急連絡先|世帯主名|世帯主|出身大学|通院先|かかりつけ医|扶養家族|勤務先名|同居人|友人|同僚|上司|大家|借主|主治医|患者名|生徒名|教師名|販売者名|顧客担当者|担当者名|責任者名|代表者名|カード名義人|カード名義|名義人|代表|従業員名|社員名|会員名|利用者名|申込者名|申請者名|登録者名|来客名|宿泊者名|搭乗者名|運転者名|配達員名|身元保証人|連帯保証人|保証人名|相続人|遺言執行者|後見人|親権者|扶養者|被扶養者|同居家族|家族氏名|同僚名|相続人名|後見人名|義母|義父|継母|継父|親友|恋人|婚約者|管理人名|保証人氏名|担当者氏名|責任者氏名|代表者氏名|従業員氏名|会員氏名|申込者氏名|担当者|代表者|診断名|給料|月給|保険証番号|住民票コード|基礎年金番号|学生証番号|社員番号|PINコード|振込名義|口座名義人|振込人|入金者|送金者|代表者カナ|担当者カナ|顧客カナ|保証人|保護者|続柄|旧姓|賞与|借入残高|ローン残高|卒業校|血圧|心拍数|体温|服薬|処方薬|主催者名|主催者|登壇者名|登壇者|発表者名|発表者|司会者名|司会者|審判名|審判|介護者名|介護者|賃借人名|賃借人|賃貸人名|賃貸人|原告名|原告|被告名|被告|申立人名|申立人|有権者名|有権者|作業者名|作業者|設置者名|設置者|技術者名|技術者|検査員名|検査員|監査人名|監査人|設計者名|設計者|開発者名|開発者|保守担当者|保守担当|貢献者名|貢献者|搭乗者|乗客名|乗客|利用者|来場者名|来場者|参加者名|参加者|購読者名|購読者|視聴者名|視聴者|応募者名|応募者|候補者名|候補者|承認者名|承認者|審査員名|審査員|運転手名|運転手|配達者名|配達者|目撃者名|目撃者|借入人名|借入人|貸付人名|貸付人|被保険者名|被保険者|契約者名|契約者|請求者名|請求者|弁護士名|弁護士"; // 判定74 役割ラベル // 判定73 保証人・保護者・健康/金融ラベル // 判定72 振込・入金・カナ系ラベル // 判定71 担当者・代表者・診断名・給料・本人確認番号ラベル // 判定70 家族形態・役割氏名ラベル // 判定69 家族・役割・保証人等のラベル // 判定62/66 誕生日追加／判定63 機微属性ラベル／判定65 学校・家族・本籍・緊急連絡先
  const enLabel = "full name|customer name|recipient name|full_name|customer_name|marital status|blood type|date of birth|birth date|bank account|account number|name|address|account_number|bank_account|phone|email|date_of_birth|dob|age|gender|occupation|salary|income|nationality|religion|emergency contact|birthdate|born on|place of birth|home town|hometown|passport number|social security number|security answer|tax id|recipient|ship to|deliver to|passport no|license no|account no|routing no|swift code|ssn|social security|credit card|card no|wife name|husband|mother|father|sister|brother|daughter|son|neighbor|roommate|friend|colleague|boss|landlord|tenant|doctor|patient|student|teacher|seller|merchant|client|guardian|next of kin|beneficiary|applicant|registrant|guest name|cardholder|account holder|holder name|wife|coworker|classmate|teammate|housemate|landlady|nanny|tutor|mentor|volunteer|donor|heir|executor|trustee|guarantor|co-signer|cosigner|stepmother|stepfather|godparent|life partner|best friend|ex-wife|ex-husband|supervisor|nominee|candidate|approver|reviewer|assignee|reporter|diagnosis|medical record|heart rate|gender identity|remitter|depositor|policy[ _]holder|spouse|guarantor name|guardian name|passenger|organizer|speaker|presenter|referee|caregiver|lessee|lessor|host|installer|technician|inspector|auditor|designer|developer|maintainer|contributor|complainant|defendant|plaintiff|voter|rider|attendee|participant|subscriber|visitor|courier|driver|witness|borrower|lender|insured|claimant|attorney|director|founder|president|manager|admin|moderator|operator|partner|vendor|supplier|editor|creator|translator|photographer|model|influencer|resident|citizen|shipper|consignor|payee"; // 判定74 役割ラベル // 判定73 spouse等の役割ラベル // 判定72 remitter/depositor/policy holder // 判定71 業務役割・健康ラベル // 判定70 家族形態・役割ラベル // 判定69 家族・役割ラベル // 判定68 宛先・本人確認番号の略記ラベル // 判定63/66 空白区切りラベル／判定64 nationality/religion/marital status／判定65 emergency contact・birthdate
  return scrubSecretText(text.normalize("NFKC")) // #270 全角数字も対象に／判定60 秘密ラベル・Bearer・既知トークン形式を先に伏せる
    // #858 秘密同義語のラベル付き値（JSON/コロン/空白形式）を自由文でも伏せる
    .replace(/("(?:passcode|pass_code|ssh_key|hmac_key|security_answer|mother_maiden_name|maiden_name)"\s*:\s*")[^"]*(")/gi, "$1***$2")
    .replace(/\b((?:passcode|pass_code|ssh_key|hmac_key|security_answer|mother_maiden_name|maiden_name)\s*[:=]\s*)([^,;\n\r}]+)/gi, "$1***")
    .replace(/\b((?:passcode|pass_code|ssh_key|hmac_key|security_answer|mother_maiden_name|maiden_name)\s+(?:is\s+)?)(\S+)/gi, "$1***")
    // 判定60: 氏名・住所等のラベル付き値（JSON/コロン/空白形式）もPIIモードでは伏せる。
    // 「商品名:」の名前部分では発火させない（直前が商・製の場合は除く）。
    .replace(new RegExp(`("(?:${jaLabel}|${enLabel})"\\s*:\\s*")[^"]*(")`, "gi"), "$1***$2")
    .replace(new RegExp(`(?<![商製])((?:${jaLabel})\\d*\\s*[:：=]\\s*)([^,;\\n\\r}]+)`, "g"), "$1***")
    .replace(new RegExp(`(?<![商製])((?:${jaLabel})(?:は|が)\\s*)([^,;、\\n\\r}]+)`, "g"), "$1***") // 判定62 氏名は…/住所は…形式
    .replace(new RegExp(`\\b((?:${enLabel})\\s*[:=]\\s*)([^,;\\n\\r}]+)`, "gi"), "$1***")
    .replace(new RegExp(`(?<![商製])((?:${jaLabel})[ \\t]+)([^\\n\\r]+)`, "g"), "$1***")
    // 判定63: 【氏名】山田／氏名「山田」等の括弧ラベル形式
    .replace(new RegExp(`(【(?:${jaLabel})】\\s*)([^\\s,;、\\n\\r}]+)`, "g"), "$1***")
    .replace(new RegExp(`((?:${jaLabel})\\s*[「『])[^」』]+([」』])`, "g"), "$1***$2")
    .replace(new RegExp(`\\b((?:${enLabel})[ \\t]+(?:is[ \\t]+)?)(\\S+(?:[ \\t]+\\S+)?)`, "gi"), "$1***")
    // 判定64: customer Yamada Taro（大文字始まりの氏名様式のみ。customer support等は伏せない）
    .replace(/\b((?:customer|buyer|recipient|shipper|consignee)[ \t]+)([A-Z][A-Za-z'-]+(?:[ \t]+[A-Z][A-Za-z'-]+)+)/g, "$1***")
    // 判定64: 氏名[山田太郎]等の角括弧ラベル形式
    .replace(new RegExp(`((?:${jaLabel})\\s*\\[)[^\\]]+(\\])`, "g"), "$1***$2")
    // 判定71: SNSハンドル/IDのラベル付き値（LINE ID・Instagram等の個人紐付け）
    .replace(/\b((?:LINE|Instagram|Twitter|X|Discord|Facebook|TikTok|Telegram|YouTube|GitHub)\s*(?:ID|id|アカウント|ユーザー名|username|handle)?\s*[:：=]\s*)@?[\w.]{2,64}/g, "$1***")
    // 判定75: Discordハンドル（名前#1234）・区切りなし郵便番号ラベルも伏せる
    .replace(/\b((?:Discord)\s+)@[\w.]{2,64}(?:#\d{4})?/gi, "$1***")
    .replace(/\b((?:Discord)\s+)[\w.]{2,64}#\d{4}/gi, "$1***")
    .replace(/(?<![\w.])[A-Za-z0-9_.]{2,32}#\d{4}(?![\w])/g, "***")
    .replace(/(郵便番号\s*[:：=]?\s*)\d{7}(?!\d)/g, "$1***")
    .replace(EMAIL_RE, "***@***")
    .replace(PHONE_RE, "***-****-****")
    .replace(POSTAL_RE, "***-****")
    // 判定74: ラベルなしの住所・生年月日・敬称付き氏名・ハンドルもPIIモードでは伏せる。
    // 住所は都道府県＋市区町村＋番地様式に限る（店舗所在地の一般案内だけでは発火しない）。
    .replace(/(?:北海道|東京都|京都府|大阪府|.{2,3}県)[^\s,;、\n\r]{1,30}?(?:市|区|町|村)[^\s,;、\n\r]{0,30}?\d{1,4}(?:[-ー]\d{1,4}){0,3}(?:番地|番|号|丁目)?/g, "***")
    .replace(/(?:19|20)\d{2}年\d{1,2}月\d{1,2}日(?:生まれ|生|出生)/g, "***")
    .replace(/\b(?:born|birth)\s*(?:on\s*)?(?:19|20)\d{2}[-\/]\d{1,2}[-\/]\d{1,2}\b/gi, "***")
    .replace(/[\u4e00-\u9fff\u3040-\u30ff]{2,10}(?:様|さん|氏|先生|殿)/g, "***")
    .replace(/(?<![\w.+-])@[A-Za-z0-9_][A-Za-z0-9_.\-]{1,63}(?![\w.\-]*\.[A-Za-z]{2,})/g, "***")
    // #562 カード番号（4-4-4-4）・マイナンバー様式（4-4-4／12桁連続）
    .replace(/(?<!\d)\d{4}[- .]\d{4}[- .]\d{4}[- .]\d{4}(?!\d)|(?<!\d)\d{4}[- .]\d{6}[- .]\d{5}(?!\d)|(?<!\d)\d{4}[- .]\d{6}[- .]\d{4}(?!\d)|(?<!\d)\d{13,19}(?!\d)/g, "***") // #695/#777 連続13〜19桁・Amex 4-6-5・Diners 4-6-4・ドット区切り
    .replace(/(?<!\d)\d{4}[- .]\d{4}[- .]\d{4}(?!\d)|(?<!\d)\d{12}(?!\d)/g, "***");
}

const normalizeKey = normalizePersonalKey; // #664

function maskPiiValue(v: unknown, depth=0): unknown { if(depth>50) return '***';
  if (typeof v === "string") return v.length > 0 ? "***" : v;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") return "***"; // 判定77 BigIntも伏せる
  if (v instanceof Date) return "***"; // 判定77 個人キー配下の日付は伏せる（空オブジェクト化しない）
  if (Array.isArray(v)) return v.map((x) => maskPiiValue(x, depth+1));
  if (v !== null && typeof v === "object") { const deep=(x:unknown,d=0):unknown=>d>50?"***":Array.isArray(x)?x.map(y=>deep(y,d+1)):x instanceof Map?[...x.entries()].map(([kk,vv])=>[typeof kk==="string"?scrubPiiText(kk):deep(kk,d+1),deep(vv,d+1)]):x instanceof Set?[...x.values()].map(y=>deep(y,d+1)):x instanceof Date?"***":x!==null&&typeof x==="object"?(()=>{const o:Record<string,unknown>={};for(const [kk,vv] of Object.entries(x as Record<string,unknown>))setOwnKey(o,uniqueOutKey(o,scrubPiiText(kk)),deep(vv,d+1));return o;})():typeof x==="string"?(x?"***":x):typeof x==="number"||typeof x==="boolean"||typeof x==="bigint"?"***":x; return deep(v); } // #523／判定77 Map/Set/Date/BigIntも空化させない
  return v;
}

function maskPiiInner(value: unknown, inPersonalContext: boolean, depth=0, inProductContext=false): unknown { if(depth>50) return "***"; // #304 深いネストで落ちない
  if (typeof value === "string") return scrubPiiText(value);
  // 判定77: Map/Set/Date/BigIntを空オブジェクト化させずcompactと変換形を統一する
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (value instanceof Map) {
    return [...value.entries()].map(([k, v]) => {
      if (typeof k !== "string") return [maskPiiInner(k, inPersonalContext, depth + 1, inProductContext), maskPiiInner(v, inPersonalContext, depth + 1, inProductContext)];
      const nk = normalizeKey(k);
      const scalarRoot = isScalarPersonalRoot(nk, v) && (typeof v === "string" || typeof v === "number" || typeof v === "boolean" || typeof v === "bigint");
      const attribute = PII_ATTRIBUTE_KEYS.has(nk) && (inPersonalContext || !inProductContext);
      const masked = scalarRoot || attribute || PII_KEYS.has(nk) || isPersonalKeyNormalized(nk) || ["shop_memo","memo","note","message","comment","tracking_number"].includes(nk)
        || (inPersonalContext && (PERSONAL_CONTEXT_KEYS.has(nk) || isContextKeyNormalized(nk)))
        ? maskPiiValue(v)
        : maskPiiInner(v, inPersonalContext || isPersonalContextRoot(nk) || nk === "contact", depth + 1, inProductContext || PRODUCT_CONTEXT_ROOTS.has(nk));
      return [scrubPiiText(k), masked];
    });
  }
  if (value instanceof Set) return [...value.values()].map((v) => maskPiiInner(v, inPersonalContext, depth + 1, inProductContext));
  if (Array.isArray(value)) {
    // 判定77: 通常マスキングでMapが[キー,値]配列化した後も、キー判定で値を伏せる
    // （customer_nameの部分表示がPIIモードで残らないようにする）。
    if (value.length === 2 && typeof value[0] === "string") {
      const nk = normalizeKey(value[0]);
      const scalarRoot = isScalarPersonalRoot(nk, value[1]) && (typeof value[1] === "string" || typeof value[1] === "number" || typeof value[1] === "boolean" || typeof value[1] === "bigint");
      const attribute = PII_ATTRIBUTE_KEYS.has(nk) && (inPersonalContext || !inProductContext);
      if (scalarRoot || attribute || PII_KEYS.has(nk) || isPersonalKeyNormalized(nk) || ["shop_memo","memo","note","message","comment","tracking_number"].includes(nk)
        || (inPersonalContext && (PERSONAL_CONTEXT_KEYS.has(nk) || isContextKeyNormalized(nk)))) {
        return [scrubPiiText(value[0]), maskPiiValue(value[1])];
      }
    }
    return value.map((v) => maskPiiInner(v, inPersonalContext, depth+1, inProductContext));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const nk = normalizeKey(k);
      const outKey = scrubPiiText(k); // #402 キー自体のPIIも伏せる
      const scalarRoot = isScalarPersonalRoot(nk, v) && (typeof v === "string" || typeof v === "number" || typeof v === "boolean" || typeof v === "bigint"); // #664/判定77 文字列customer/seller等の役割・容器スカラー
      const attribute = PII_ATTRIBUTE_KEYS.has(nk) && (inPersonalContext || !inProductContext); // 判定77 属性・位置はトップレベルでも伏せる（商品・店舗仕様は保持）
      if (scalarRoot || attribute || PII_KEYS.has(nk) || isPersonalKeyNormalized(nk) || ["shop_memo","memo","note","message","comment","tracking_number"].includes(nk)
        || (inPersonalContext && (PERSONAL_CONTEXT_KEYS.has(nk) || isContextKeyNormalized(nk)))) { // #664 共通判定
        setOwnKey(out, uniqueOutKey(out, outKey), maskPiiValue(v)); // #665/#861
      } else {
        setOwnKey(out, uniqueOutKey(out, outKey), maskPiiInner(v, inPersonalContext || isPersonalContextRoot(nk) || nk==="contact", depth+1, inProductContext || PRODUCT_CONTEXT_ROOTS.has(nk))); // #665/#861
      }
    }
    return out;
  }
  return value;
}

/** 全出力向けの深いマスキング。元のオブジェクトは変更しない。 */
export function maskPiiDeep<T>(value: T): T {
  return maskPiiInner(maskPersonalInfo(value), false) as T; // #289 通常マスキングより弱くならないよう合成
}

/** --mask-pii / BASE_MCP_MASK_PII=1|true の判定。 */
export function isMaskPiiMode(argv: string[], env: Record<string, string | undefined>): boolean {
  return argv.includes("--mask-pii") || envFlag(env.BASE_MCP_MASK_PII);
}

/**
 * 顧客ハッシュ（#89）。プロセス起動時に生成したランダム塩で HMAC するため、
 * メールアドレスの辞書攻撃で逆引きできない。同一プロセス内では安定し、
 * リピーター集計は成立する。プロセスを跨ぐと値は変わる（永続IDではない）。
 */
const PROCESS_SALT = randomBytes(32);

export function customerHash(mail: string, salt: Buffer = PROCESS_SALT): string {
  // #618 空白ゆれ（前後・内部・全角）で同一顧客が分裂しないよう全空白を除去してからハッシュ化
  const normalized = String(mail ?? "").normalize("NFKC").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]/g, "").replace(/[\s　]+/g, "").toLowerCase(); // 判定76 不可視文字で同一顧客が分裂しない
  // 判定74: 空・メール様式でない値は同一ハッシュへ束ねない（未特定として空文字）。
  // 呼び出し側は空文字を「顧客未特定」として集計から外すこと。
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized)) return "";
  // 判定74: 衝突耐性を上げるため12桁→16桁（64bit）へ拡張する。
  return createHmac("sha256", salt).update(normalized).digest("hex").slice(0, 16);
}
