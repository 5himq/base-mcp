/**
 * 注文者情報のマスキング。
 *
 * 注文データには購入者の氏名・住所・電話・メールが含まれる。
 * デフォルトでは伏せ、利用者が明示的に include_personal_info=true を
 * 指定したときだけそのまま返す。マスキングした値はログに残さない。
 *
 * #88: 数値・配列の値、キー大文字小文字の揺れ、個人文脈
 * （customer / recipient 等の配下）での name / prefecture 等も伏せる。
 * 商品名・カテゴリ名など個人文脈外の name は伏せない。
 */

/** 常に伏せるキー（正規化後: 小文字・ハイフン→アンダースコア）。 */
const PERSONAL_KEYS = new Set([
  "mail_address", "email", "e_mail", "mail",
  "tel", "phone", "phone_number", "mobile", "telephone",
  "zip_code", "postal_code", "zip",
  "address", "address2", "shipping_address", "billing_address",
  "first", "last", "first_kana", "last_kana",
  "customer_name", "buyer_name", "full_name", "name_kana", "customer_name_kana", "shipping_name_kana", "recipient_name_kana", "buyer_name_kana", "recipient_name",
  "name_first", "name_last", "first_name", "last_name", "email_address",
  "family_name","given_name","surname","firstname","lastname","fullname","payer_name","user_name","member_name","furigana","emailaddress","e_mail_address","氏名","住所","氏名カナ","フリガナ","郵便番号","電話番号","メールアドレス","宛名","お名前","名前カナ", // #420 表記揺れ
  "remark", "shop_memo", "tracking_number",
  "sei", "mei", "sei_kana", "mei_kana", "sender_name", "receiver", "addressee", "sender",
  "addr1", "addr2", "pref", "zip_code_first", "zip_code_second",
  "メール", "生年月日", "口座番号", "氏", "名", "都道府県", "市区町村", "番地", "名前", // #664
]);

/** 個人文脈の配下でのみ伏せるキー（商品名等を誤って伏せないため）。 */
export const PERSONAL_CONTEXT_KEYS = new Set([
  "name", "display", "prefecture", "city", "town", "street", "country", "recipient", // #717 display
  "building", "room", "floor", "company", "kana", "address1", "address2",
  // #591 shippingAddress配下のline1/line2/state、delivery配下のpref/addr、options配下のtext
  "line1", "line2", "line_1", "line_2", "state", "province", "region", "pref", "addr", "text", "value",
  // #859 個人文脈配下の位置・属性・SNS ID（customer.id等の一般識別子は保持する）
  "location", "latitude", "longitude", "lat", "lng", "lon", "coordinates", "gps",
  "age", "gender", "sex", "occupation", "job", "job_title", "employer", "workplace",
  "line_id", "line_account", "twitter_id", "twitter_handle", "instagram_id", "instagram_handle",
  "facebook_id", "discord_id", "discord_handle", "sns_id", "sns_account", "social_id", "social_account", "x_id", "handle",
  // 判定62: 個人文脈配下の身体・健康・属性（商品のweight/height等は文脈外で保持）
  "weight", "height", "allergy", "allergies", "blood_type", "salary", "income", "annual_income",
  "diagnosis", "medical_history", "health_condition", "nationality", "religion", "marital_status",
  "birthplace", "hometown", "school", "university", "credit_score", "bank_balance", "account_balance",
]);

/** 配下を個人文脈として扱うキー。 */
export const PERSONAL_CONTEXT_ROOTS = new Set([
  "customer", "recipient", "buyer", "purchaser", "orderer", "sender", "receiver", "addressee", // #664
  "person", "personal", "personal_info", "shipping", "billing", "delivery_address", "customer_address", "delivery", "ship_to", "consignee", "customers", "users", "user", "account", "contact", "payer", "member", "gift", "addresses", "billing_info", "contact_info", "gift_recipient", "shipping_info", "options", "option", "order_options", "item_options", "customer_info", "recipient_info", "billing_address_info", "shipping_address", "billing_address", // #466/#494/#591
  // 判定60: 個人・決済文脈のルート揺れ（配下name/city等が残っていた）
  "deliver_to", "order_customer", "purchaser_info", "billing_contact", "shipping_contact", "delivery_contact", "contact_person", "payment_info", "card_info", "identity", "profile", "member_info", "user_info", "owner", "staff", "employee", "sender_info", "buyer_info", "customer_profile", "user_profile", "member_profile", "account_info", "personal_profile", "contact_details", "billing_details", "shipping_details", "delivery_details", "payment_details", "card_details", "bank_info", "identity_info", "account_holder", "bank_account", "emergency_contact", "return_address",
]);

/** 判定61: オブジェクト配下だけ個人文脈にするルート（payment:"creditcard"等の
 * スカラー値は伏せない。配下のname/city等だけ伏せる）。複数形・連番形も含む。 */
const PERSONAL_CONTAINER_ROOTS = new Set([
  "shipper", "consignor", "beneficiary", "payee", "cardholder", "card_holder", "holder",
  "registrant", "applicant", "guest", "payment", "card", "bank", "receipt",
  "members", "accounts", "contacts", "recipients", "senders", "owners", "employees",
  "profiles", "identities", "buyers", "purchasers", "orderers", "consignees",
  // 判定62: *_info形・役割ルート（スカラー値は伏せず配下name/city等だけ伏せる）
  "applicant_info", "registrant_info", "guest_info", "shipper_info", "consignor_info",
  "beneficiary_info", "payee_info", "cardholder_info", "holder_info", "representative_info",
  "guardian_info", "parent_info", "spouse_info", "child_info", "family_info", "emergency_info",
  "return_info", "invoice_info", "receipt_info", "delivery_person", "courier", "driver",
  "visitor", "attendee", "participant", "subscriber", "follower", "admin", "moderator",
  "operator", "manager", "president", "director", "founder", "partner", "vendor", "supplier", "seller", "model",
  "client", "patient", "student", "teacher", "resident", "citizen",
  // 判定63: 家族・役割・取引先ルート（スカラー値は伏せず配下name/city等だけ伏せる）
  "guardian", "parent", "spouse", "child", "family", "invoice", "bank_holder",
  "emergency_person", "kin", "relative", "friend", "colleague", "boss", "subordinate",
  "editor", "translator", "photographer",  "influencer", "creator", 
  "merchant", "landlord", "tenant", "borrower", "lender", "insured", "policyholder",
  "claimant", "witness", "notary", "attorney", "doctor", "nurse", "pharmacist",
  "shop_owner", "store_owner", "delivery_man",
  // 判定64: 家族・近隣ルート（スカラーは伏せず配下name/city等だけ伏せる）
  "mother", "father", "wife", "husband", "sister", "brother", "daughter", "son",
  "neighbor", "roommate", "emergency", "grandparent", "uncle", "aunt", "cousin",
  // 判定65: 家族・恋人・一覧ルート（スカラーは伏せず配下name/city等だけ伏せる）
  "grandmother", "grandfather", "grandma", "grandpa", "niece", "nephew",
  "in_law", "mother_in_law", "father_in_law", "stepmother", "stepfather",
  "stepsister", "stepbrother", "fiance", "fiancee", "girlfriend", "boyfriend",
  "gift_recipients", "emergency_contacts",
  // 判定66: 複数形・世帯・役割一覧ルート（スカラーは伏せず配下name/city等だけ伏せる）
  "children", "parents", "friends", "siblings", "relatives", "neighbors", "roommates",
  "doctors", "patients", "students", "clients", "vendors", "suppliers", "sellers",
  "merchants", "tenants", "landlords", "colleagues", "guardians", "spouses",
  "dependents", "household", "households", "family_members_list", "emergency_people",
  "contact_people", "next_of_kin_list", "beneficiaries", "payees", "cardholders",
  "registrants", "applicants", "guests", "visitors", "attendees", "participants",
  "subscribers", "followers", "admins", "managers", "partners", "couriers", "drivers",
  "residents", "citizens", "teachers", "nurses", "attorneys", "witnesses", "claimants",
  "borrowers", "lenders", "insureds", "policyholders", "editors", "creators",
  "influencers", "models", "photographers", "translators", "subordinates", "bosses",
  "grandparents", "uncles", "aunts", "cousins", "daughters", "sons", "sisters",
  "brothers", "mothers", "fathers", "wives", "husbands", "girlfriends", "boyfriends",
  "fiances", "nieces", "nephews", "stepmothers", "in_laws", "kinfolk", "loved_ones",
  "significant_other", "emergency_persons", "delivery_people", "salespeople",
  "account_manager", "customer_success", "support_agent", "help_desk", "front_desk",
  "receptionist", "concierge", "housekeeper", "babysitter", "caregiver", "caretaker",
  // 判定69: 家族形態・同僚/同級生・保証人/相続人等の役割ルート
  "dependent", "sibling", "stepchild", "stepchildren", "stepparent", "stepparents",
  "stepfamily", "godparent", "godparents", "godmother", "godfather", "godchild",
  "adoptive_parent", "foster_parent", "birth_mother", "birth_father", "ex_wife",
  "ex_husband", "ex_partner", "former_spouse", "common_law_partner", "life_partner",
  "domestic_partner", "best_friend", "close_friend", "childhood_friend",
  "work_colleague", "team_member", "team_members", "coworker", "coworkers",
  "classmate", "classmates", "schoolmate", "teammate", "teammates", "housemate",
  "housemates", "flatmate", "flatmates", "landlady", "host_family", "au_pair",
  "nanny", "tutor", "mentor", "mentee", "coach", "trainee", "intern", "volunteer",
  "donor", "sponsor", "patron", "benefactor", "heir", "heiress", "executor",
  "trustee", "legal_representative", "authorized_representative", "proxy",
  "delegate", "nominee", "assignee", "assignor", "lessee", "lessor", "mortgagor",
  "mortgagee", "guarantor", "co_signer", "cosigner", "joint_account_holder",
  "authorized_user", "card_user", "account_user", "primary_contact",
  "secondary_contact", "alternate_contact", "billing_party", "shipping_party",
  "receiving_party", "sending_party", "paying_party", "family_member",
  "household_member", "kin", "next_of_kin",
  "governess", "guardian_ad_litem", "power_of_attorney", "next_friend",
  "account_managers", "support_agents", "receptionists", "concierges",
  "housekeepers", "babysitters", "caregivers", "caretakers", "significant_others",
  // 判定71: 業務役割ルート（配下name/city等を伏せる。スカラーは従来どおり保持）
  "supervisor", "candidate", "approver", "reviewer", "assignee", "reporter",
  "supervisors", "candidates", "approvers", "reviewers", "assignees", "reporters", "nominees",
  // 判定72: 振込人・入金者・保険契約者・営業担当の容器（配下name等を伏せる）
  "depositor", "remitter", "policy_holder", "sales_rep",
  "depositors", "remitters", "policy_holders", "sales_reps",
  // 判定73: 主催者・登壇者・搭乗者・審判・窓口・担当等の容器（配下name/city等を伏せる）
  "host", "hosts", "passenger", "passengers", "organizer", "organizers",
  "speaker", "speakers", "presenter", "presenters", "referee", "referees",
  "contact_window", "in_charge", "installer", "technician", "inspector",
  "auditor", "designer", "developer", "maintainer", "contributor",
  "complainant", "defendant", "plaintiff", "voter", "rider", "lessee_info",
  "host_info", "passenger_info", "organizer_info", "speaker_info", "referee_info",
  // 判定75: 決済/配送先・贈答・来場/予約・取引/専門職の容器
  "checkout_customer", "shipping_destination", "delivery_destination", "invoice_recipient",
  "gift_from", "gift_to", "present_recipient", "wedding_guest", "event_attendee",
  "ticket_holder", "reservation_holder", "booking_guest", "hotel_guest", "referrer",
  "agent", "broker", "salesperson", "salesperson_info", "affiliate", "investor",
  "shareholder", "executive", "professor", "lawyer", "accountant", "consultant",
  "contractor", "freelancer", "streamer", "youtuber", "administrator",
]);
const isPersonalContextRootUncached = (nk: string): boolean => {
  if (PERSONAL_CONTEXT_ROOTS.has(nk) || PERSONAL_CONTAINER_ROOTS.has(nk)) return true;
  if (/^(customer|buyer|purchaser|orderer|recipient|sender|receiver|addressee|consignee|user|member|account|contact|payer|owner|staff|employee|person|profile|identity)\d+$/.test(nk)) return true;
  if (/_person$/.test(nk) || /_owner$/.test(nk)) return true; // 判定63 billing_person/shop_owner等の配下も個人文脈
  // 判定74: *_list/*_info/*_details/*_profile/*_data/*_members/*_people等の
  // 容器接尾辞と複数形（-s/-es/-ies）を剥がして基底で判定する。
  // customer_list/hosts_info/passengers_list/families等も個人文脈にする。
  // item_list/product_info等の商品系は基底が個人ルートでないため対象外のまま。
  // 判定77: 修飾接頭辞（main_customer/primary_customer/sub_customer等）と
  // 英字サフィックス（customer_a/customer_b等）も剥がして基底で判定する。
  // main_item/sub_category/primary_key等は基底が個人ルートでないため対象外。
  const isRoot = (b: string): boolean => {
    if (PERSONAL_CONTEXT_ROOTS.has(b) || PERSONAL_CONTAINER_ROOTS.has(b)) return true;
    const singular = b.endsWith("ies") ? `${b.slice(0, -3)}y`
      : b.endsWith("sses") || b.endsWith("shes") || b.endsWith("ches") ? b.slice(0, -2)
      : b.endsWith("s") && !b.endsWith("ss") ? b.slice(0, -1) : b;
    return PERSONAL_CONTEXT_ROOTS.has(singular) || PERSONAL_CONTAINER_ROOTS.has(singular);
  };
  let base = nk;
  for (let i = 0; i < 6; i++) {
    if (isRoot(base)) return true;
    const stripped = base
      .replace(/\d+$/, "")
      .replace(/_(list|info|details|detail|profile|data|record|records|members|people|persons|contacts|addresses|recipients|users|accounts)$/, "")
      .replace(/^(main|primary|sub|first|second|third|alternate|alternative|backup|lead|chief|head|senior|junior|former|current|new|old|other|another|additional|extra|my|our|your|their|his|her)_/, "")
      .replace(/^[a-z]_/, "")
      .replace(/_(main|primary|sub|first|second|third|alternate|backup)$/, "")
      .replace(/_[a-z]$/, "");
    if (stripped === base || stripped === "") break;
    base = stripped;
  }
  if (isRoot(base)) return true;
  if (/^(created|updated|modified|deleted|assigned|reported|submitted|reviewed|verified|confirmed|ordered|placed|requested|approved)_(by|to)$/.test(nk)) return true;
  if (/^(billing|shipping|receiving|sending|paying|ordered|contracting)_party$/.test(nk)) return true;
  return false;
};
export const isPersonalContextRoot = (nk: string): boolean =>
  /^[a-z0-9_]{1,64}$/.test(nk) ? cachedKeyClass(`root:${nk}`, () => isPersonalContextRootUncached(nk)) : isPersonalContextRootUncached(nk);
/** 判定75: 繰り返し現れる通常フィールド名の判定を有界キャッシュで高速化する
 * （共有参照DAG・大規模一覧でキー分類の正規表現群が支配的になるため。
 * 個人情報を含み得る自由なキーはキャッシュしない）。 */
const keyClassCache = new Map<string, unknown>();
function cachedKeyClass<T>(cacheKey: string, compute: () => T): T {
  const hit = keyClassCache.get(cacheKey);
  if (hit !== undefined) return hit as T;
  const value = compute();
  if (keyClassCache.size >= 2000) keyClassCache.clear();
  keyClassCache.set(cacheKey, value);
  return value;
}
const isSimpleFieldKey = (k: string) => /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(k);
function normalizeKey(key: string): string {
  if (isSimpleFieldKey(key)) return cachedKeyClass(`nk:${key}`, () => normalizeKeyUncached(key));
  return normalizeKeyUncached(key);
}
function normalizeKeyUncached(key: string): string {
  return key.normalize("NFKC").replace(/[\u200b-\u200f\ufeff\u00ad]/g,"").trim().replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().replace(/[-\s　./\\:;|#]+/g, "_"); // 判定76 customer:name/customerIDNumber等の平坦化・頭字語ゆれ // #270/#367/#420/#696 平坦化キー
}
/** #664 masking/pii共通のキー正規化。 */
export const normalizePersonalKey = normalizeKey;
/** #665 伏せ字・正規化でキーが衝突しても上書きでデータを失わないよう連番を付ける。 */
export function uniqueOutKey(out: Record<string, unknown>, key: string): string {
  // #784 プロトタイプ由来キー（toString/constructor等）を衝突扱いしない。自前プロパティのみ判定。
  const has = (k: string) => Object.prototype.hasOwnProperty.call(out, k);
  if (!has(key)) return key;
  for (let i = 2; ; i++) { const k = `${key} (${i})`; if (!has(k)) return k; }
}

/** #861 __proto__を自前キーとして保持する（代入だとプロトタイプ差し替えで消失する）。 */
export function setOwnKey(out: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__") Object.defineProperty(out, key, { value, enumerable: true, configurable: true, writable: true });
  else out[key] = value;
}

function maskScalar(key: string, v: string): string {
  switch (key) {
    case "mail_address":
    case "email":
    case "e_mail":
    case "mail":
    case "email_address": {
      const at = v.indexOf("@");
      if (at <= 0) return "***";
      return `${Array.from(v)[0]}***@${v.slice(at + 1)}`;
    }
    case "tel":
    case "phone":
    case "phone_number":
    case "mobile":
    case "telephone":
    case "telephone_number":
      return v.length >= 4 ? `***-****-${v.slice(-4)}` : "***";
    case "zip_code":
    case "postal_code":
    case "zip":
    case "zipcode":
    case "postcode":
    case "post_code":
    case "postal":
      return v.length >= 3 ? `${v.slice(0, 3)}-****` : "***";
    case "first":
    case "last":
    case "first_kana":
    case "last_kana":
    case "name":
    case "customer_name":
    case "buyer_name":
    case "full_name":
    case "name_kana":
    case "recipient_name":
    case "name_first":
    case "name_last":
    case "first_name":
    case "last_name":
    case "recipient":
    case "family_name": case "given_name": case "surname": case "firstname": case "lastname":
    case "payer_name": case "user_name": case "member_name": case "furigana": case "氏名":
    case "sei": case "mei": case "sei_kana": case "mei_kana": case "sender_name": case "receiver": case "addressee": case "氏": case "名": case "名前": // #664
      return v.length > 0 ? `${Array.from(v)[0]}***` : "***"; // 判定76 サロゲートペアの氏名を分断しない
    default:
      return "***";
  }
}

/** 判定75: 共有参照DAGの指数展開を総ノード予算で止める（循環でなくても
 * {p:a,q:a} の入れ子は深さ上限内でも指数個に展開するため）。予算超過分は伏せる。 */
interface MaskBudget { nodes: number }
const newMaskBudget = (): MaskBudget => ({ nodes: 100_000 });
const spendMaskNode = (b: MaskBudget): boolean => --b.nodes >= 0;
function maskValue(key: string, v: unknown, depth=0, budget: MaskBudget = newMaskBudget()): unknown { if(depth>50 || !spendMaskNode(budget)) return '***';
  if (typeof v === "string") return v.length > 0 ? maskScalar(key, v) : v;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") return "***"; // 判定77 BigIntも伏せる
  if (v instanceof Date) return "***"; // 判定77 個人キー配下の日付は伏せる（空オブジェクト化しない）
  if (Array.isArray(v)) return v.map((x) => maskValue(key, x, depth+1, budget));
  if (v !== null && typeof v === "object") { const deep=(x:unknown,d=0):unknown=>d>50||!spendMaskNode(budget)?"***":Array.isArray(x)?x.map(y=>deep(y,d+1)):x instanceof Map?[...x.entries()].map(([kk,vv])=>[typeof kk==="string"?scrubFreeContactText(kk):deep(kk,d+1),deep(vv,d+1)]):x instanceof Set?[...x.values()].map(y=>deep(y,d+1)):x instanceof Date?"***":x!==null&&typeof x==="object"?(()=>{const o:Record<string,unknown>={};for(const [kk,vv] of Object.entries(x as Record<string,unknown>))setOwnKey(o,uniqueOutKey(o,scrubFreeContactText(kk)),deep(vv,d+1));return o;})():typeof x==="string"?(x?"***":x):typeof x==="number"||typeof x==="boolean"||typeof x==="bigint"?"***":x; return isSecretKey(key)||/(memo|note|comment|remark|tracking_number|options|value)/.test(key)?deep(v):maskInner(v,true,depth+1,budget); } // #523/#563 自由文・秘密系は全leaf／判定77 Map/Set/Date/BigIntも空化させない
  return v;
}

// #563 秘密キー: secret_key/auth/credential/cookie/session_id/token_value/apikey_value/
// encryption_key等も伏せる。token_present/token_env/token_count等の有無・件数表示は伏せない。
const isSecretKeyNormalizedUncached=(nk:string)=>["access_token","token","password","passwd","secret","api_key","apikey","authorization","auth_token","refresh_token","private_key","auth","credential","credentials","cookie","bearer","otp","pin_code","session_id","jwt","access_key_id","verification_code"].includes(nk)
||/(^|_)(jwt|verification_code|access_key_id|secret_access_key)(_|$)/.test(nk) // #664
||/(^|_)(access|secret|private|api)_?key(_id|_value)?$/.test(nk)
||/(^|_)(verification|verify|auth|otp|pin)_?code$/.test(nk)
||/_(token|password|passwd|secret|api_key|apikey|authorization|credential|credentials|cookie)$/.test(nk)
||/(^|_)(secret|password|passwd|credential|credentials|cookie|bearer|otp)(_|$)/.test(nk)
||/^(token|apikey|api_key|auth|session|secret)_(value|key|id|code)$/.test(nk)
||/(^|_)(api|private|secret|master|encryption|signing|access|client|session)_?key$/.test(nk)
||/(^|_)session_(id|token|key)$/.test(nk)
||/(^|_)(pwd|passphrase|totp)(_(value|code|secret|hash))?$/.test(nk) // #775 秘密の同義語（totp_enabled等の有無表示は伏せない）
||/(^|_)(mfa|recovery|backup)_(code|codes|secret|token|key)$/.test(nk) // #775 mfa_code/recovery_code（mfa_enabledは伏せない）
||/(^|_)(access|refresh|id|session|auth|bearer)?_?(token|key)_value$/.test(nk) // access_token_value/refresh_token_value/auth_key_value（token_present等は伏せない）
||/(^|_)(pin|otp|password|passwd|secret|credential|auth_key)_value$/.test(nk) // pin_value等
||nk==="__proto__" // #861 キーは保持し値は全leaf伏せる
||/(^|_)(passcode|pass_code|ssh_key|hmac_key|security_answer|mother_maiden_name|maiden_name)(_|$)/.test(nk) // #858 秘密の同義語
||/(^|_)(ssh|hmac)_(key|secret|token|private_key)(_|$)/.test(nk) // #858
||/(^|_)(salt|key_material|seed_phrase|mnemonic|recovery_phrase|service_account_key|auth_header|authorization_header|confirmation_code|security_question|mother_name|maiden)(_|$)/.test(nk) // 判定60 秘密・復旧系の揺れ
||/(^|_)(verification|verify|auth|otp|pin|confirmation)_?code_?\d+$/.test(nk) // 判定60 auth_code2等の連番
||/(^|_)(coupon|gift|invite|download|share|point|reward)_code(_\d+)?$/.test(nk) // 判定60 交換・招待コード（referral_codeは共有前提のため保持）
||/(^|_)(download|share|invite|gift|coupon|customer|member|user|account)_key(_\d+)?$/.test(nk) // 判定60 配布・個人紐付けキー（unique/order/item/shop_keyは保持）
// 判定61: 秘密キーの揺れ（consumer_key/encryption_key_id/PEM/service_account）
||/(^|_)(consumer|webhook_signing|signing|encryption|master|private|secret|api|access|session|client)_?key(_id|_value)?$/.test(nk)
||/(^|_)(cert|key|private|certificate)_pem$/.test(nk)||nk==="service_account"
// 判定62: 秘密値の連番形・ライセンス系キー（unique_key/sort_key/skuは保持）
||/(^|_)(access|refresh|id|session|auth|bearer|api|private|secret)?_?(token|key|secret|password)_value_?\d+$/.test(nk)
||/(^|_)(license|activation|serial|certificate|registration|product)_key(_\d+)?$/.test(nk)
// 判定63: 秘密キーの連番形（token2/access_token2/pin2等。token_count等の件数表示は伏せない）
||/(^|_)(access_token|refresh_token|auth_token|id_token|token|secret_key|private_key|api_key|apikey|secret|password|passwd|pin|otp|totp)_?\d+$/.test(nk)
// 判定63: 認証情報を含むURL・接続文字列キー（upload_urlは発行ツールの正規出力のため対象外）
||/(^|_)(webhook_url|webhook|signed_url|presigned_url|download_url|share_url|invite_url|reset_url|password_reset_url|magic_link|login_link|connection_string|database_url|redis_url|postgres_url|mysql_url|mongodb_url|amqp_url|smtp_url|dsn)$/.test(nk)
// 判定64: 秘密キーの連番形（cellular2/fax2/auth2/cookie2/session2/encryption_key2等。
// token_count等の件数・有無表示は伏せない）とclient_id
||/(^|_)(cellular|fax|auth|cookie|session|encryption_key|signing_key|auth_header|authorization_header)_?\d+$/.test(nk)
||/(^|_)client_id(_\d+)?$/.test(nk)
// 判定65: 秘密キーの連番形（credential2/jwt2/license_key2/recovery_code2等。
// credential_count等の件数表示は伏せない）
||/(^|_)(credential|credentials|bearer|jwt|passcode|pass_code)_?\d+$/.test(nk)
||/(^|_)(ssh|hmac)_key_?\d+$/.test(nk)
||/(^|_)(encryption|signing|master|private|secret|api|access|session|client)_key_(id|value)_?\d+$/.test(nk)
||/(^|_)(license|activation|serial|certificate|registration|product)_key_?\d+$/.test(nk)
||/(^|_)(license|activation|recovery|backup|mfa|verification|confirmation|security)_code_?\d+$/.test(nk)
// 判定66: 一語連結の秘密キー・セキュリティ回答の連番形
||/(^|_)(apisecret|authsecret|securitycode|hint_answer)(_|$)/.test(nk)
||/(^|_)(security_answer|mother_maiden_name|maiden_name)_?\d*$/.test(nk)
// 判定67: リセット/ログイン/アクセス/有効化等のコード（連番含む。product_code等は保持）
||/(^|_)(reset|login|access|activation|magic|unlock|entry|door)_code_?\d*$/.test(nk)
// 判定68: 物理アクセス系コード・鍵・passphrase連番・個人ID番号（item_id/order_id/product_code/sort_keyは保持）
||/(^|_)(door|lock|gate|alarm|safe|vault|garage|intercom|key)_?(code|pin)_?\d*$/.test(nk)
||/(^|_)(room|spare)_key_?\d*$/.test(nk)
||/(^|_)passphrase_?\d+$/.test(nk)
||/^(customer|member|user|account|employee|student|patient)_id_number_?\d*$/.test(nk)
 // 判定70: カード/ATM/端末等のPIN・管理系コード・ダイヤル・ウォレットシード
 ||/(^|_)(card|atm|bank|account|user|member|customer|device|windows|verification|confirmation|reset|login|recovery|backup|keypad)_pin_?\d*$/.test(nk)
 ||/(^|_)(keypad|elevator|parking|storage|master|admin|service|technician|installer|maintenance|one_time|single_use)_code_?\d*$/.test(nk)
 ||/(^|_)(door|lock|alarm|vault|gate)_combination_?\d*$/.test(nk)
 ||/(^|_)(wallet|hd|signing|totp|backup|recovery)_seed_?\d*$/.test(nk)
 ||/^(keystore|xprv)$/.test(nk)
// 判定72: PIN値の連番・復号鍵・クーポン番号（pin_value2/decryption_key/coupon_number）
||/(^|_)(pin_value|decryption_key|coupon_number)_?\d*$/.test(nk)
// 判定74: SNS・決済・会議等の秘密キー（client_secret/channel_secret/payment_token等。
// referral/promo等の共有前提コード・token_count等の件数表示は従来どおり保持）
||/(^|_)(client|channel|consumer|webhook|signing|app|application|consumer_api)_secret_?\d*$/.test(nk)
||/(^|_)(payment|card|bank|wallet|paypal|stripe|square|adyen|checkout|billing)_(token|key|secret|credential|credentials|password)_?\d*$/.test(nk)
||/(^|_)(line|discord|twitter|instagram|facebook|tiktok|telegram|youtube|github|google|apple|microsoft|slack|zoom|teams)_(secret|token|key|password|credential|channel_secret|access_token)_?\d*$/.test(nk)
||/(^|_)(meeting|zoom|teams|webex)_(password|passcode|pin)_?\d*$/.test(nk)
||/(^|_)(wallet|seed|mnemonic)_(private_key|seed|mnemonic|password|passphrase)_?\d*$/.test(nk)
||/(^|_)(bank_account_number|account_routing_number|routing_account_number|iban_number|swift_bic_code)_?\d*$/.test(nk)
// 判定77: カード番号の略記（card_num/cc_num/card_no連番等。order_num/product_numは保持）
||/(^|_)(card|cc)_(num|no|number)_?\d*$/.test(nk);
export const isSecretKeyNormalized=(nk:string):boolean=>/^[a-z0-9_]{1,64}$/.test(nk)?cachedKeyClass(`secret:${nk}`,()=>isSecretKeyNormalizedUncached(nk)):isSecretKeyNormalizedUncached(nk);
const isSecretKey = isSecretKeyNormalized;
const isPersonalKeyNormalizedUncached=(nk:string)=>PERSONAL_KEYS.has(nk)||isSecretKey(nk)||/(^|_)(shipping|billing|customer|delivery)?_?address_?\d*$/.test(nk)||nk==="addresses"||/(^|_)(family|given|sur|first|last|full|payer|user|member|account|owner)_?name$/.test(nk)||/^(firstname|lastname|fullname|username|membername|surname|furigana|emailaddress)$/.test(nk)||/(氏名|住所|フリガナ|郵便番号|電話番号|メールアドレス)/.test(nk)|| // #420
/(^|_)(shipping|purchaser|delivery|buyer|customer|recipient|consignee|orderer|ship_to|deliver_to)_(name|name_kana|kana|zip|zipcode|postal_code|tel|phone|email|mail_address|prefecture|city|town|building|company)$/.test(nk)||nk==="customer_zip"||nk==="contact"||/(^|_)(mail_address|email|phone|tel|mobile)(_|$)/.test(nk)||nk.endsWith("_address")||nk.startsWith("address_line")||/(^|_)(memo|note|message|comment)(_|$)/.test(nk)||/(^|_)(display_name|contact_name|building_name|room_number)$/.test(nk)||["zipcode","postcode","telephone_number","cellular","fax_number","post_code","postal","zip_code_1","zip_code_2"].includes(nk)
||/^(billing|billing_info|contact_info|gift_recipient|shipping_info|customer_info|recipient_info)$/.test(nk) // #494 文字列値でも全体を伏せる
||/(^|_)(zip|zipcode|zip_code|postal_code|postcode|post_code)(_\d+)?$/.test(nk) // #494 zip表記揺れ
||/(^|_)(my_?number|credit_?card|card_?number|bank_?account|passport|birth_?date|date_?of_?birth|birthday|national_?id|drivers?_?license|insurance_?number)(_|$)/.test(nk) // #562 本人確認系ID
||/^(ship|shipping|delivery|recipient|consignee|ship_to|deliver_to)_(name|pref|addr|address|zip|tel|phone|email)$/.test(nk) // #591 ship_name/delivery_pref/delivery_addr
||/^(account_holder|holder_name|bank_account_holder|representative|representative_name|rep_name|birth|birth_ymd|birth_day|dob)$/.test(nk) // #591
||/^(line1|line2|line_1|line_2)$/.test(nk) // #591 住所行は単独でも伏せる
||/^(sei|mei)(_kana)?$/.test(nk)||/(^|_)(sei|mei)(_kana)?$/.test(nk) // #664 姓/名ローマ字
||/^(sender|receiver|addressee)(_name|_kana|_name_kana)?$/.test(nk)||/(^|_)(sender|receiver|addressee)_(name|kana)$/.test(nk)
||/^(addr1|addr2|addr_1|addr_2|pref)$/.test(nk)||/(^|_)(addr1|addr2|pref)$/.test(nk)
||/(^|_)(zip|zipcode|zip_code|postal_code|postcode|post_code)_(first|second)$/.test(nk)
||/(メール|生年月日|口座番号|都道府県|市区町村|番地|氏名|名前|宛名|お届け先|送付先|配送先|届け先|郵便|電話|住所|氏名カナ|フリガナ|携帯|連絡先|購入者名|受取人名|お客様名)/.test(nk)||/^(氏|名)$/.test(nk) // #664/#696 携帯番号・連絡先・購入者名・受取人名・お客様名
||/(^|_)(cellular|contact)_(number|no|num|phone|tel)$/.test(nk) // cellular_number/contact_number
||/(^|_)(telephone|fax|mobile|phone|tel)_(no|number|num)$/.test(nk)||/(^|_)emergency_?contact(_|$)/.test(nk) // #696
||/^(mailaddress|emails|mail_addresses|email_addresses|address_detail|address_details|address_full|gift_sender)$/.test(nk) // #717
||/(^|_)(billing|shipper|consignee|gift|sender|receiver)_?name$/.test(nk)
||/(^|_)(tracking|waybill|delivery|shipment|shipping)_(no|number|id|code)$/.test(nk)||/^(waybill|tracking_no)$/.test(nk)
||/^(cvv|cvc|security_code|pin|account_no|account_number|identity_number|license_number|residence_card|company_name|bank_name|branch_name|room_no)$/.test(nk)
||/^zipcode_?\d+$/.test(nk)
||/(^|_)(customer|buyer|recipient|purchaser|orderer|consignee|sender|receiver|payer|member|account|owner|contact|emergencycontact|emergency_contact)name(kana)?$/.test(nk) // #775 一語連結 customername/emergencycontactname（productname等は対象外）
||/(^|_)(postalcode|phonenumber|telephonenumber|mobilenumber|cellphone|cellnumber|mobilephone|contactphone|contactnumber|emergencycontact|emergencyphone|mailingaddress|shippingaddress|billingaddress|homeaddress|streetaddress|customeraddress|recipientaddress)$/.test(nk) // #775 一語連結 postalcode/phonenumber/cellphone等
||/(^|_)cell_?phone(_|$)/.test(nk)||/(緊急連絡先)/.test(nk) // #775 緊急連絡先（氏名・電話を含む）
||/(^|_)(customer|buyer|recipient|purchaser|orderer|consignee|sender|receiver|payer|member|account|owner|contact|billing|shipping|ship|delivery|gift)_(name|name_kana|name_kanji|kana|kanji|kanji_name|kana_name|zip|zip_code|postal_code|tel|phone|email|mail_address|address)_?\d*$/.test(nk) // #857 customer_name2/ship_kana/billing_kana等（商品名は対象外）
||/^(kanji|kana)_name_?\d*$/.test(nk)||/^name_(kanji|kana)_?\d*$/.test(nk) // #857 kanji_name/name_kanji
||/(^|_)(zip_code|zipcode|postal_code|postcode|post_code|zip)_?\d+$/.test(nk) // #857 zip_code3
||/(^|_)(tel|phone|email|mail_address|address|full_name|first_name|last_name|family_name|given_name|name_kana)_?\d+$/.test(nk) // #857 連番付き個人キー
// 判定60: 氏名・連絡先・住所・本人確認・金融系キーの揺れ（商品メタデータの*_nameは対象外）
||/(^|_)(return|staff|contact_person|person_in_charge|in_charge|account_holder|name_of_customer|real|legal|birth|former|screen|nick|pen|stage|login)_?name(_kana)?(_\d+)?$/.test(nk)
||/^(contact_person|person_in_charge|nickname|user_alias|login_id|holder_kana|name_of_customer)$/.test(nk)
||/(^|_)(address|prefecture|city|town|street)_kana$/.test(nk)
||/(^|_)(display_name|building_name|company_name|room_number|room_no|fax_no|card_number|account_number|my_number|dob|age)_?\d+$/.test(nk)
||/^(cell_number|cell_no|fax|postal\d+|zip_no|postal_no|addr_line_?\d+|address_no|house_number|apartment_no|suite_no|unit_no|floor_no|building_no)$/.test(nk)
||/^(billing|shipping|delivery|customer|recipient|home|work|company)_street$/.test(nk)
||/^(date_birth|individual_number|personal_number|residence_number|license_no|insurance_no|license_plate|vehicle_number|card_no|branch_code|bank_code|swift_code|iban|routing_number|tax_id)$/.test(nk)
// 判定61: 宛先・氏名・カード・金融・本人確認・端末/IP系キーの揺れ
||/(^|_)(bcc|reply_to|cc_email|bcc_email)$/.test(nk)
||/^name_of_(buyer|customer|recipient|purchaser|orderer|consignee|sender|receiver|payer|member|user|account_holder)$/.test(nk)
||/^(shipping|delivery|billing)_recipient(_name|_kana)?$/.test(nk)
||/(^|_)(employee|manager|president|person|individual|spouse|child|parent|guardian|beneficiary|representative|director|officer|founder)_name(_kana)?(_\d+)?$/.test(nk)
||/^(next_of_kin|beneficiary_account|bank_branch)$/.test(nk)||/(^|_)holder_(kana|name_kana)$/.test(nk)
||/(^|_)card_holder(_name|_kana)?$/.test(nk)||/^cardholder(_name|_kana)?$/.test(nk)
||/(^|_)card_(expiry|expiration)(_(date|month|year))?$/.test(nk)||nk==="valid_thru"
||/(^|_)(security_code|cvv|cvc)_?\d*$/.test(nk)||/(^|_)pin_(number|no)$/.test(nk)
||/^(iban_number|routing_no|tax_number|tax_no|vat_number|vat_id|ssn|social_security_number|social_security_no|license_plate_number|license_plate_no)$/.test(nk)
||/^(ip_address|ipv4|ipv6|user_ip|client_ip|remote_addr|device_id|device_identifier|advertising_id|idfa|gaid|imei|imsi)$/.test(nk)
||/(^|_)address_line_?\d*$/.test(nk)
||/^(birth_place|place_of_birth|geo_location|gps_coordinates|home_location|current_location)$/.test(nk)
// 判定62: 氏名・連絡先・ローマ字表記・SNS・位置・家族年齢の揺れ（商品メタデータは対象外）
||/(^|_)(old|alias|display|furigana|payee|receipt|employer|workplace|school|university)_name(_kana)?$/.test(nk)
||/^(kana_name_full|seimei|shimei|namae|onamae|keitai|keitai_bango|denwa|denwa_bango|juusho|yuubin_bango)$/.test(nk)
||/(^|_)(line|discord|twitter|instagram|facebook|sns|social|x)_(user_id|username|user_name|handle|account_id)$/.test(nk)
||/^(gps|geo|position|coords?)_(lat|lng|lon|latitude|longitude)$/.test(nk)||nk==="coords"
||/(^|_)(child|children|spouse|parent|family)_(age|ages|name|names)$/.test(nk)
// 判定62: 機微属性・金融・健康・生体（weight/height/allergy等の商品仕様と衝突するものは個人文脈のみ）
||/^(salary|annual_income|income|bank_balance|account_balance|credit_score|credit_limit|blood_type|medical_history|diagnosis|health_condition|birthplace|hometown|nationality|religion|political_affiliation|marital_status|family_members|card_last4|card_last_4|account_last4|fingerprint|face_id|biometric_id|voice_print)$/.test(nk)
||/(^|_)(salary|annual_income|credit_score|medical_history|blood_type)$/.test(nk)
// 判定63: 家族・役割の氏名、連絡先連番、住所行連番
||/(^|_)(partner|father|wife|husband|invoice|card|next_of_kin|kin|emergency)_name(_kana)?(_\d+)?$/.test(nk)
||/^(mail|mobile|addr)_?\d+$/.test(nk)
// 判定63: 年齢・健康・金融・本人確認の属性キー（商品仕様と衝突する裸のweight/height等は個人文脈のみのまま）
||/^(customer_age|age_years|blood_pressure|bmi|branch_number|branch_no|bank_branch_number|exp_month|exp_year|card_exp_month|card_exp_year|pension_number|pension_no|employee_no|last_four_digits|card_ending|compensation|savings|debt|loan_amount|birth_month|birth_day_of_month|born_at|wedding_date|anniversary_date|is_married|is_female|is_male|has_children|union_member|political_party|sexual_orientation|disability_status|pregnancy_status|health_status|medical_status|marital_status_text)$/.test(nk)
||/(^|_)(blood_pressure|pension_number|loan_amount)$/.test(nk)
// 判定63: SNS・端末識別子の揺れ
||/(^|_)(tiktok|telegram|youtube_channel)_(id|username|user_name|handle|account_id)$/.test(nk)
||/^(whatsapp_number|ip_addr|ipaddress|device_uuid|fingerprint_id|advertising_identifier)$/.test(nk)
// 判定64: 本人確認・個人紐付けIDの揺れ（item_id/order_id/member_id/customer_id等は保持）
||/(^|_)(youtube|whatsapp|signal)_(id|username|user_name|handle|account_id)$/.test(nk)
||/^(ssn_?\d+|taxpayer_id|residence_card_no|health_insurance_no|pension_id|employee_id|student_id|patient_id|member_no|customer_no|swift|iban_?\d+|birthplace_name)$/.test(nk)
||/(^|_)(taxpayer|employee|student|patient)_id$/.test(nk)
// 判定66: 家族・役割の氏名（連番含む。商品メタデータの*_nameは対象外）
||/(^|_)(grandmother|grandfather|grandma|grandpa|sister|brother|daughter|son|neighbor|roommate|friend|colleague|boss|subordinate|landlord|tenant|doctor|nurse|pharmacist|seller|merchant|vendor|supplier|client|patient|student|teacher|guardian|mother|father|wife|husband|spouse|partner|relative|sibling|cousin|uncle|aunt|niece|nephew|fiance|fiancee|girlfriend|boyfriend|editor|translator|photographer|model|influencer|creator|attorney|witness|claimant|borrower|lender|insured|policyholder|notary|courier|driver|visitor|attendee|participant|subscriber|follower|admin|moderator|operator|manager|president|director|founder|representative|employee|beneficiary|applicant|registrant|guest|shipper|consignor|payee|cardholder|holder)_name(_kana)?_?\d*$/.test(nk)
// 判定66: 本人確認・金融・個人紐付け番号、居住地、SNSユーザー名の連番形
||/^(pension_number_?\d+|taxpayer_number|social_security(_number|_no)?|bank_routing(_number|_no)?|swift_bic|vehicle_plate|license_plate_?\d+|employee_number|student_number|patient_number|member_number_?\d+|customer_number_?\d+|home_town|birth_city|current_city|residence_city|billing_city|shipping_city_?\d+)$/.test(nk)
||/(^|_)(line|discord|twitter|instagram|facebook|tiktok|telegram|youtube|sns|social|x)_(username|user_name|handle)_?\d+$/.test(nk)
// 判定67: 本人確認・保険・免許のID（item_id/order_id/product_code等は保持）
||/^(insurance|passport|license)_id_?\d*$/.test(nk)
// 判定69: 物理アクセス・無線・二要素・ギフト/クーポン等の秘密キーと個人番号の揺れ
||/(^|_)(entrance|building|mailbox|postbox|locker)_(code|pin)_?\d*$/.test(nk)
||/(^|_)(network|wpa|wifi|refresh)_key_?\d*$/.test(nk)||/^(pre_shared_key|psk)$/.test(nk)
||/(^|_)(bluetooth|sim|unlock|security|access|entry)_pin_?\d*$/.test(nk)||/(^|_)puk_code_?\d*$/.test(nk)
||/^(safe_combination|combination_code|mailbox_number|visa_number|pension_id_number)$/.test(nk)
||/(^|_)(cvv|cvc)_code_?\d*$/.test(nk)||/(^|_)pin_number_?\d+$/.test(nk)
||/(^|_)(2fa|two_factor)_(code|token|secret)_?\d*$/.test(nk)
||/(^|_)(gift_card|voucher|prepaid)_(code|number|pin)_?\d*$/.test(nk)
||/(^|_)(activation|license)_pin_?\d*$/.test(nk)||/(^|_)(serial|registration)_code_?\d*$/.test(nk)
// 判定69: 操作者・連絡先のスカラー値（created_by:"山田"等。配下は個人文脈で別途伏せる）
||/^(created|updated|modified|deleted|assigned|reported|submitted|reviewed|verified|confirmed|ordered|placed|requested|approved)_(by|to)$/.test(nk)
// 判定70: 家族形態・同僚/同級生・保証人/相続人等の役割氏名と操作者氏名
 ||/(^|_)(coworker|classmate|teammate|housemate|flatmate|landlady|nanny|tutor|mentor|mentee|volunteer|donor|sponsor|heir|heiress|executor|trustee|guarantor|co_signer|cosigner|authorized_user|stepmother|stepfather|stepsister|stepbrother|stepchild|stepparent|godparent|godmother|godfather|ex_wife|ex_husband|ex_partner|best_friend|close_friend|life_partner|domestic_partner|common_law_partner|host_family|au_pair|governess|primary_contact|secondary_contact|alternate_contact)_name(_kana)?_?\d*$/.test(nk)
 ||/^(created|updated|modified|deleted|assigned|reported|submitted|reviewed|verified|confirmed|ordered|placed|requested|approved)_(by|to)_name(_kana)?$/.test(nk)
 ||/^(primary|secondary|alternate)_contact$/.test(nk)
 // 判定71: 業務役割の氏名（author/artist/shop/brand等の商品メタデータは従来どおり保持）
 ||/(^|_)(nominee|candidate|supervisor|approver|reviewer|assignee|reporter)_name(_kana)?_?\d*$/.test(nk)
 // 判定71: 秘密コード・鍵の揺れ（referral/promo/discount等の共有前提コードは保持）
 ||/(^|_)(private_seed|sms_code|card_key|digital_key)_?\d*$/.test(nk)
 // 判定71: 機微属性・健康・生体・金融・本人確認・居住地（商品仕様と衝突しない形のみ）
 ||/^(gender_identity|heart_rate|medical_record|diagnosis_code|health_insurance|resident_id|id_number|certificate_number|residence|domicile|salary_amount|monthly_income|bonus_amount|debit_card|biometric|retina|iris_scan|dna|genetic_data|latitude_deg|longitude_deg|emergency_number|facebook_name|apartment|apartment_name|unit_number|floor_number)$/.test(nk)
 ||/(^|_)(gender_identity|heart_rate|medical_record|diagnosis_code|health_insurance|resident_id|certificate_number|salary_amount|monthly_income|bonus_amount|genetic_data)$/.test(nk)
 // 判定72: 振込人・入金者・契約者・営業担当・代表者/利用者の氏名・カナと携帯番号連番（cell_no2）
 ||/(^|_)(remitter|depositor|policy_holder|sales_rep|representative|user)_(name|kana|name_kana)_?\d*$/.test(nk)
 ||/(^|_)cell_(no|number)_?\d+$/.test(nk)
 // 判定73: 介護者・賃借人・訴訟当事者・搭乗者・作業者・主催/登壇者等の役割氏名と
 // 旧名・希望名・登録名等の氏名別名（author/artist/shop/brand等の商品メタデータは保持）
 ||/(^|_)(caregiver|lessee|lessor|mortgagor|complainant|defendant|plaintiff|voter|passenger|rider|installer|technician|inspector|auditor|designer|developer|maintainer|contributor|organizer|speaker|presenter|host|referee)_name(_kana)?_?\d*$/.test(nk)
 ||/(^|_)(previous|preferred|registered|official)_name(_kana)?_?\d*$/.test(nk)
 ||/^(nickname|school_name|date_of_birth|birth_date|dob)_?\d+$/.test(nk)
 // 判定73: 税務・金融・端末・車両の本人確認番号とSNS/通信ID、個人IDの連番形
 // （customer_id/member_id/order_id等の業務識別子とその連番は従来どおり保持）
 ||/^(tax_id_number|ein|ssn_last4|iban_last4|bic_code|pager_number|direct_line|signal_number|skype_id|zoom_id|teams_id|vin_number|chassis_number|engine_number|imei_number|imsi_number)$/.test(nk)
 ||/^(student|employee|patient|device)_id_?\d+$/.test(nk)
 // 判定73: 健康指標・服薬・金融属性・個人日付・位置・生体・思想信条/前科系キー
 // （weight/height等の商品仕様と衝突する裸キーは個人文脈のみのまま）
 ||/^(body_temperature|cholesterol|blood_sugar|medication_name|prescription|allergies_list|vaccination_status|pension_amount|debt_amount|credit_balance|tax_amount_due|income_tax|net_worth|assets_total|graduation_date|hire_date|termination_date|admission_date|discharge_date|exact_location|work_location|fingerprint_data|face_data|voice_data|biometric_data|dna_data|voting_record|religious_affiliation|ethnic_origin|criminal_record|court_case_number|arrest_record)$/.test(nk)
 ||/^(latitude|longitude)_?\d+$/.test(nk)
 // 判定74: SNS・通信サービスのハンドル/ID別名（threads/bluesky/mastodon/whatsapp等）
 ||/(^|_)(threads|bluesky|mastodon|snapchat|pinterest|linkedin|whatsapp|wechat|kakao|viber|signal|line|discord|twitter|instagram|facebook|tiktok|telegram|youtube|sns|social|x)_(id|username|user_name|handle|account|account_id)_?\d*$/.test(nk)
 ||/^(line_id|line_account|whatsapp_id|wechat_id|kakao_id|signal_id|threads_id|bluesky_handle|mastodon_handle|snapchat_username|linkedin_id)_?\d*$/.test(nk)
 // 判定75: 住所略記・請求先/役割氏名・カード番号略記・位置キーの揺れ
 ||/(^|_)(customer|billing|shipping|delivery|recipient|buyer|home|work)_addr_?\d*$/.test(nk)
 ||/(^|_)(bill_to|ship_to|deliver_to|ceo|referrer|introducer|agent|broker|affiliate|investor|shareholder|executive|professor|lawyer|accountant|consultant|contractor|freelancer|streamer|youtuber)_name(_kana)?_?\d*$/.test(nk)
 ||/^(delivery_person|salesperson|account_manager|support_agent|administrator|cc_number|cc_no|card_cc_number)$/.test(nk)
 ||/^(home|work|current|last|checkin|check_in|residence)_(latitude|longitude|lat|lng|lon|location|coordinates)$/.test(nk)
 ||/^(last_location|checkin_location|check_in_location|home_latitude|home_longitude)$/.test(nk)
 // 判定77: 番号略記（card_num/account_num/passport_num等。order_num/item_numは保持）と
 // 個人紐付け位置（customer_latitude/customer_longitude等。shop_latitudeは保持）
 ||/(^|_)(card|cc|account|passport|license|insurance|bank|phone|tel|mobile|cell|zip|postal|my|tax|member|customer|employee|student|patient|pension|residence)_(num|no)_?\d*$/.test(nk)
 ||/(^|_)(main_|primary_|sub_)?(customer|buyer|recipient|purchaser|orderer|consignee|sender|receiver|user|member|account|owner|contact|payer|employee|student|patient|home|work|current|last|residence|billing|shipping|delivery)_(latitude|longitude|lat|lng|lon|location|gps|coordinates)_?\d*$/.test(nk)
 // 判定77: 日本語の秘密・本人確認ラベル（自由文ラベル判定と統一する）
 ||/(パスワード|秘密鍵|認証コード|確認コード|検証コード|セキュリティコード|ワンタイム|暗証番号|カード番号|パスポート番号|免許証番号|保険証番号|年金番号|合言葉|シードフレーズ|認証情報|秘密情報)/.test(nk);
export const isPersonalKeyNormalized=(nk:string):boolean=>/^[a-z0-9_]{1,64}$/.test(nk)?cachedKeyClass(`personal:${nk}`,()=>isPersonalKeyNormalizedUncached(nk)):isPersonalKeyNormalizedUncached(nk);
const isPersonalKey = isPersonalKeyNormalized;
const isContextKeyNormalizedUncached=(nk:string)=>PERSONAL_CONTEXT_KEYS.has(nk)||/_(name|kana|kanji|address)_?\d*$/.test(nk)||["zipcode","postcode","telephone_number","city_name","prefecture_name"].includes(nk)
||/^(name|kana|kanji|display|prefecture|city|town|street|country|building|room|company|location|latitude|longitude|age|gender|sex|occupation)_?\d*$/.test(nk) // #857/#859 個人文脈内の連番・属性
||/(^|_)(line|twitter|instagram|facebook|discord|sns|social|x)_(id|account|handle)$/.test(nk); // #859 SNS ID（id単独は保持）
export const isContextKeyNormalized=(nk:string):boolean=>/^[a-z0-9_]{1,64}$/.test(nk)?cachedKeyClass(`context:${nk}`,()=>isContextKeyNormalizedUncached(nk)):isContextKeyNormalizedUncached(nk);
/** 自由文電話（pii.ts PHONE_RE と同判定）。#776 区切りなし連続・+81形式も伏せる。
 * 連続は携帯11桁（0[5789]0…）・固定10桁（0…）・+81始まりだけに限り、
 * 注文番号等の一般の数字列は伏せない。全角数字・全角記号（０９０－…／＋８１…）と
 * 国番号81始まり連続12桁（8190…）、海外電話（+44…／+1-202-555-0123）も伏せる。
 * 本文全体はNFKC化せず、該当箇所だけを置換する（商品名等の表記を変えない）。 */
const D = "[0-9０-９]"; // 半角・全角数字
const SEP = "[-\\s.．/_\\u2010-\\u2015\\u2212－ー・･]"; // 判定72 中黒区切り（090・1234・5678）も電話区切り // 判定61 長音符区切り／判定62 スラッシュ・アンダースコア区切りも電話区切り
const FREE_PHONE_RE = new RegExp(
  `(?<!${D})[（(][0０]${D}{1,4}[）)]${D}{7,8}(?!${D})` + // 判定72 括弧直結（(090)12345678）
  `|(?<!${D})[+＋][8８][1１]\\([0０]\\)${D}{1,3}${SEP}${D}{1,4}${SEP}${D}{3,4}(?!${D})` + // 判定62 +81(0)90-…形式
  `|(?<!${D})[（(][0０]${D}{1,4}[）)]${SEP}?${D}{1,4}${SEP}${D}{3,4}(?!${D})` + // 判定62 全角括弧（０９０）…
  `|(?<!${D})[0０]${D}{2,3}[（(]${D}{3,4}[）)]${D}{3,4}(?!${D})` + // 判定62 全角括弧 ０９０（１２３４）５６７８
  `|(?<!${D})(?:[+＋]?[8８][1１]${SEP}[1-9１-９]${D}{0,3}|[0０]${D}{1,4})${SEP}${D}{1,4}${SEP}${D}{3,4}(?!${D})` +
  `|(?<!${D})[+＋][8８][1１][1-9１-９]${D}{8,9}(?!${D})` +
  `|(?<!${D})[8８][1１][5789５７８９][0０]${D}{8}(?!${D})` + // 8190…連続12桁
  `|(?<!${D})[0０][5789５７８９][0０]${D}{8}(?!${D})` +
  `|(?<!${D})[0０]${D}{9}(?!${D})` +
  `|(?<!${D})\\+\\d{1,3}(?:[-\\s.]\\d{1,4}){2,5}(?!\\d)` + // 海外電話 +44 20 7946 0958 / +1-202-555-0123
  `|(?<!${D})\\+\\d{10,15}(?!\\d)` +
  `|(?<!${D})00\\d{1,3}(?:[-\\s.]\\d{1,4}){2,5}(?!\\d)` + // 判定74 国際電話 0044-20-7946-0958
  `|(?<!${D})\\(\\+\\d{1,3}\\)[-\\s.]?\\d{1,4}(?:[-\\s.]\\d{1,4}){1,4}(?!\\d)` + // 判定74 (+44)20-7946-0958
  `|(?<!${D})\\+\\d{1,3}\\(0\\)\\d{1,4}(?:[-\\s.]\\d{1,4}){1,4}(?!\\d)` + // 判定74 +44(0)20-7946-0958
  `|(?<!${D})[0０]${D}{2,3}\\(${D}{3,4}\\)${D}{3,4}(?!${D})`, "g"); // 判定61 090(1234)5678形式
// 判定77: 空白区切り（taro @ example . jp）と多段[dot]（taro [at] example
// [dot] co [dot] jp）も全体を伏せる。ドメインはラベル（区切り ラベル）+ 形式で、
// 最終ラベルは2文字以上。判定76 国際化ドメイン（例え.テスト等）も伏せる。
export const FREE_EMAIL_RE = (() => {
  // 判定75: 量指定子を上限付きにして線形化する（"090-".repeat(20000)等の
  // 長大な英数字・区切り列で無上限のlocal/labelが二乗時間になっていた）。
  // local部64字・ドメインラベル63字はメールアドレス自体の上限に合わせる。
  const local = "[A-Za-z0-9._%+\\-Ａ-Ｚａ-ｚ０-９．＿％＋－]{1,64}";
  const label = "[A-Za-z0-9\\-Ａ-Ｚａ-ｚ０-９－\\u3040-\\u30ff\\u4e00-\\u9fff]{1,63}";
  const dotSep = "(?:\\s{0,4}[.．。]\\s{0,4}|\\s{0,4}\\[\\s{0,4}dot\\s{0,4}\\]\\s{0,4}|\\s{0,4}\\(\\s{0,4}dot\\s{0,4}\\)\\s{0,4})";
  const domain = `${label}(?:${dotSep}${label}){0,10}${dotSep}`;
  // 密着@／[at]形式は従来どおり最終ラベル2文字以上。空白@形式は
  // 「hello @everyone. Next」等のメンション文を食わないよう既知TLD/2文字に限る。
  const adjacent = `${local}(?:[@＠]|\\s{0,4}\\[\\s{0,4}(?:at|＠|@)\\s{0,4}\\]\\s{0,4}|\\s{0,4}\\(\\s{0,4}(?:at|＠|@)\\s{0,4}\\)\\s{0,4})${domain}[A-Za-zＡ-Ｚａ-ｚ\\u3040-\\u30ff\\u4e00-\\u9fff]{2,63}`;
  const spaced = `${local}(?:\\s{1,4}[@＠]\\s{0,4}|\\s{0,4}[@＠]\\s{1,4})${domain}(?:[A-Za-z]{2}|com|net|org|io|ai|app|dev|info|biz|me|tv|shop|store|site|online|xyz|top|club|live|link|tech|blog|news|pro|edu|gov|museum|travel|invalid|example|test|local|internal|[\\u3040-\\u30ff\\u4e00-\\u9fff]{2,63})(?![A-Za-z0-9])`;
  return new RegExp(`${adjacent}|${spaced}`, "gi");
})();
/** 判定72: 自由文の秘密・メール・電話をまとめて伏せる（compact単体でも使う共通経路）。
 * 判定77: 〒付き郵便番号・カード番号様式も通常マスキングと同様にここで伏せる
 * （電話判定が部分だけを食べて残りを残さないよう、電話より先に適用する）。 */
export function scrubFreeContactText(s: string): string {
  // 判定75: 単純な識別子・短い英字列は秘密ラベル（区切り必須）・メール・電話の
  // いずれにも当たらないため高速経路で返す（既知トークン接頭辞は除く）。
  if (/^[a-z][a-z0-9_]{0,63}$/.test(s) && !/^(sk_|rk_|whsec_|ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|xox[baprs]_|npm_|pypi_|glpat_|shpat_|sq0atp_|lin_api_|mfa_|dop_v1_)/.test(s)) return s;
  return scrubSecretText(s)
    .replace(new RegExp(`〒\\s?${D}{3}[-－ー\\s]?${D}{4}(?!${D})`, "g"), "〒***-****")
    .replace(new RegExp(`(?<!${D})${D}{4}[- .]${D}{4}[- .]${D}{4}[- .]${D}{4}(?!${D})|(?<!${D})${D}{4}[- .]${D}{6}[- .]${D}{5}(?!${D})|(?<!${D})${D}{4}[- .]${D}{6}[- .]${D}{4}(?!${D})|(?<!${D})${D}{15,16}(?!${D})`, "g"), "***")
    .replace(FREE_EMAIL_RE, "***@***").replace(FREE_PHONE_RE, "***-****-****");
}
/**
 * 判定60: 自由文中の秘密（ラベル付き値・Bearer・既知トークン形式・秘密鍵ブロック）を伏せる。
 * 電話番号等の部分置換より先に適用し、トークンの英字部分だけが残る事態を防ぐ。
 * masking（通常自由文）・pii（PIIモード）・client（APIエラー詳細）で共通利用する。
 */
/** 判定77: ラベル付き秘密・個人値の汎用判定（1621〜1623）。
 * 英語ラベル＋全角コロン/助詞は・が（password：値、passwordは値）、
 * JSON引用キー形式（"otp":"値","cvv":123,"パスワード":"値"等）、
 * コロン形式ラベル（card_number:/seed_phrase:/magic_link:/カード番号:等）を
 * 秘密/個人キー判定（isSecretKeyNormalized/isPersonalKeyNormalized）と統一して伏せる。
 * token_count/api_version/order_id等の件数・識別子ラベルは判定に当たらないため保持する。 */
function scrubLabeledSecrets(s: string): string {
  // 判定75: ラベル表記の正規化回避（全角ｐａｓｓｗｏｒｄ・半角カナﾊﾟｽﾜｰﾄﾞ・
  // ゼロ幅入りpass\u200bword・JSON \u0070assword・HTML実体&#112;assword）を
  // 復号・NFKC化して秘密/個人ラベル判定し、値だけを伏せる（ラベル原文は残す）。
  s = s.replace(
    /((?:\\u\{[0-9a-fA-F]{1,6}\}|\\u[0-9a-fA-F]{4}|&#(?:x[0-9a-fA-F]{1,6}|\d{1,7});|[A-Za-z0-9_-]|[Ａ-Ｚａ-ｚ０-９＿－]|[\u3040-\u30ff\u4e00-\u9fff\uff66-\uff9f]|[\u200b-\u200f\ufeff\u00ad]){2,80})(\s*["']?\s*(?:[:：=＝]|は|が)\s*)("[^"\n]*"|'[^'\n]*'|[^\s",}\]]+)/g,
    (m, label: string, sep: string, val: string) => {
      const decoded = label
        .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/\\u([0-9a-fA-F]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
        .replace(/&#x([0-9a-fA-F]{1,6});/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d{1,7});/g, (_, d: string) => { const n = Number(d); return n <= 0x10ffff ? String.fromCodePoint(n) : _; });
      const nk = normalizeKey(decoded);
      if (!isSecretKeyNormalized(nk) && !isPersonalKeyNormalized(nk)) return m;
      if (val.startsWith('"') || val.startsWith("'")) return `${label}${sep}${val[0]}***${val[0]}`;
      return `${label}${sep}***`;
    },
  );
  return s
    // シードフレーズ系は複数語の値全体を伏せる（先頭語だけ伏せて残りを残さない）
    .replace(/\b((?:seed[\s_-]?phrase|mnemonic(?:[\s_-]?phrase)?|recovery[\s_-]?phrase|private[\s_-]?seed)\s*(?:[:：=]|は|が)\s*)[^,;\n\r}]+/gi, "$1***")
    // 空白区切りの複合ラベル（card number:/magic link:/seed phrase:等）
    .replace(/\b((?:card|account|passport|license|insurance|phone|security|verification|auth|pin|seed|magic|private|secret|api|access|refresh|client|signing|encryption|master|session|recovery|backup|gift|coupon)[\s_-](?:number|no|num|code|key|token|phrase|link|secret|id)\s*(?:[:：=]|は|が)\s*)("?)[^\s",}\]]+/gi, "$1$2***")
    // JSON引用キー形式。入れ子オブジェクト値は内側のキーを個別に判定する。
    .replace(/(["'])([^"'\n]{1,80})\1(\s*[:：]\s*)("[^"\n]*"|'[^'\n]*'|\[[^\]\n]*\]|(?![{[])[^\s,}\]]+)/g,
      (m, q: string, key: string, sep: string, val: string) => {
        const nk = normalizeKey(key);
        if (!isSecretKeyNormalized(nk) && !isPersonalKeyNormalized(nk)) return m;
        if (val.startsWith('"') || val.startsWith("'")) return `${q}${key}${q}${sep}${val[0]}***${val[0]}`;
        if (val.startsWith("[")) return val === "[]" ? m : `${q}${key}${q}${sep}[***]`;
        return `${q}${key}${q}${sep}***`;
      })
    // 英語ラベル＋コロン（全角含む）/等号/助詞は・が
    .replace(/\b([A-Za-z][A-Za-z0-9_-]{1,60})(\s*(?:[:：=]|は|が)\s*)("?)([^\s",}\]]+)/g,
      (m, label: string, sep: string, quote: string) => {
        const nk = normalizeKey(label);
        return isSecretKeyNormalized(nk) || isPersonalKeyNormalized(nk) ? `${label}${sep}${quote}***` : m;
      })
    // 日本語ラベル＋コロン（全角含む）/等号/助詞は・が
    .replace(/([\u3040-\u30ff\u4e00-\u9fff]{2,24})(\s*(?:[:：=]|は|が)\s*)(\S+)/g,
      (m, label: string, sep: string) => {
        const nk = normalizeKey(label);
        return isSecretKeyNormalized(nk) || isPersonalKeyNormalized(nk) ? `${label}${sep}***` : m;
      });
}
export function scrubSecretText(s: string): string {
  return scrubLabeledSecrets(s
    // 判定74: PW=/pwd=等の略記・LINE ID等のSNS IDラベル付き値も伏せる
    .replace(/\b((?:pw|pwd|pass|password)\s*[:=]\s*"?)[^\s",}\]]+/gi, "$1***")
    .replace(/\b((?:LINE|line)[_\s]*(?:ID|id|アカウント)?\s*[:：=]\s*)@?[\w.\-]{2,64}/g, "$1***")
    .replace(/((?:ライン|LINE)(?:の)?(?:ID|id|アカウント)(?:は|が|[:：=]|\s+)\s*)@?[\w.\-]{2,64}/g, "$1***")
    .replace(/\b((?:instagram|twitter|discord|facebook|tiktok|telegram|threads|bluesky|mastodon)[_\s]*(?:ID|id|username|handle|アカウント)?\s*[:：=]\s*)@?[\w.\-]{2,64}/gi, "$1***")
    // 判定73: ビザ/在留カード/送金経路/カード期限/車両・端末/位置/合言葉等のラベル付き値
    .replace(/\b((?:visa[\s_-]?(?:number|no)|residence[\s_-]?card(?:[\s_-]?(?:number|no))?|routing[\s_-]?(?:number|no)|swift(?:[\s_-]?code)?|bic(?:[\s_-]?code)?|license[\s_-]?plate(?:[\s_-]?(?:number|no))?|mac[\s_-]?address|ip[\s_-]?address|card[\s_-]?(?:expiry|expiration)|exp(?:iry|iration)?[\s_-]?date)\s*(?:[:=]\s*|is\s+)?)(\S+)/gi, "$1***")
    .replace(/((?:ビザ番号|在留カード番号|支店番号|店番号|金融機関コード|車両ナンバー|ナンバープレート|MACアドレス|IPアドレス|緯度|経度|合言葉|リカバリーコード|招待コード|有効期限)(?:は|が|[:：=]|\s+)\s*)(\S+)/g, "$1***")
    .replace(/\b((?:exp|expiry)\s*[:=]\s*)(\d{1,2}\s*\/\s*\d{2,4})/gi, "$1***")
    .replace(/((?:PIN|pin)(?:は|が|[:：=]|\s+)\s*)([0-9０-９]{4,8})/g, "$1***")
    .replace(/(郵便\s*)([0-9０-９]{7})(?!\d)/g, "$1***")
    // 判定71: PINコード・保険証/住民票/基礎年金等の本人確認番号ラベル。
    // 区切り付き数字列（1234 5678 9012等）は全体を伏せる（先頭群だけ伏せて残りを残さない）。
    .replace(/((?:PINコード|pinコード|保険証番号|健康保険証番号|住民票コード|基礎年金番号|年金手帳番号|学生証番号|社員番号|職員番号|マイナンバーカード|マイナンバー|個人番号)(?:は|が|[:：=]|\s+)\s*)([0-9０-９A-Za-z][0-9０-９A-Za-z -]*[0-9０-９A-Za-z]|[0-9０-９A-Za-z])/g, "$1***")
    .replace(/((?:健康保険証)\s*記号\s*)([0-9０-９]+)(\s*番号\s*)([0-9０-９]+)/g, "$1***$3***")
    .replace(/\b((?:sms[\\s_-]?code|private[\\s_-]?seed|card[\\s_-]?key|digital[\\s_-]?key)\\s*(?:[:=]\\s*|is\\s+)?)(\\S+)/gi, "$1***")
    // 判定69: 無線・物理アクセス・二要素・ギフト/クーポン等のラベル付き値
    .replace(/\b((?:network[\s_-]?key|pre[\s_-]?shared[\s_-]?key|psk|safe[\s_-]?combination|combination[\s_-]?code|locker[\s_-]?code|mailbox[\s_-]?code|entrance[\s_-]?code|building[\s_-]?code|puk[\s_-]?code|recovery[\s_-]?key|backup[\s_-]?key|gift[\s_-]?card[\s_-]?code|voucher[\s_-]?code|2fa[\s_-]?code|two[\s_-]?factor[\s_-]?code|totp[\s_-]?code)\s*(?:[:=]\s*|is\s+)?)(\S+)/gi, "$1***")
    .replace(/((?:玄関コード|無線LANキー|金庫の番号|ダイヤル番号|入館コード|入室コード|セキュリティキー|復旧キー|バックアップキー|ギフトカード番号|クーポンコード|認証アプリのコード|宅配ボックス暗証番号|ロッカー暗証番号)(?:は|が|[:：=]|\s+)\s*)(\S+)/g, "$1***")
    // 判定70: カード/ATM/端末PIN・管理系コード・ダイヤル・ウォレットシードのラベル付き値
    .replace(/\b((?:(?:card|atm|device|keypad|verification|confirmation|reset|login|recovery|backup)[\s_-]?pin|(?:keypad|elevator|parking|storage|master|admin|service|technician|installer|maintenance|one[\s_-]?time|single[\s_-]?use)[\s_-]?code|(?:door|lock|alarm|vault|gate)[\s_-]?combination|(?:wallet|recovery|backup|signing|totp)[\s_-]?seed|mnemonic[\s_-]?phrase)\s*(?:[:=]\s*|is\s+)?)(\S+)/gi, "$1***")
    .replace(/((?:鍵盤コード|エレベーターコード|管理者コード|マスターコード|金庫ダイヤル|駐車場コード|倉庫コード)(?:は|が|[:：=]|\s+)\s*)(\S+)/g, "$1***")
    // 判定68: secret/security question answerは汎用secretラベルより先に値ごと伏せる
    // （先に処理しないと "secret *** answer: 値" と答えだけ残る）
    .replace(/\b((?:secret|security)\s+question(?:\s+answer)?\s*(?:[:=]\s*|is\s+)?)(\S+)/gi, "$1***")
    .replace(/\b((?:seed\s+phrase|mnemonic(?:\s+phrase)?|recovery\s+phrase|private\s+seed)\s*(?:[:=]\s*|is\s+)?)([^,;\n\r}]+)/gi, "$1***")
    .replace(/\b((?:door|lock|gate|alarm|safe|vault|garage|intercom|key)[\s_-]?(?:code|pin)\s*(?:[:=]\s*|is\s+)?)(\S+)/gi, "$1***")
    .replace(/\b((?:auth|authentication|authorization)[\s_-]?code\s*(?:[:=]\s*|is\s+)?)(\S+)/gi, "$1***")
    .replace(/\b((?:session[\s_-]?id|session[\s_-]?token)\s*(?:[:=]\s*|is\s+)?)(\S+)/gi, "$1***")
    .replace(/((?:鍵番号|暗証コード|ドアコード|ロックコード|金庫の暗証番号|シードフレーズ|ニーモニック|復旧フレーズ|セッションID)(?:は|が|[:：=]|\s+)\s*)(\S+)/g, "$1***")
    // 判定65: secret access key句は汎用secretラベルより先に値ごと伏せる
    .replace(/\b((?:aws\s+)?secret\s+access\s+key\s*(?:is\s+|[:=]\s*)?)(\S+)/gi, "$1***")
    // 判定63: PGP形式（PRIVATE KEY BLOCK）も秘密鍵ブロックとして伏せる
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, "***")
    // 判定63: Authorizationの方式名の後ろの資格情報・Cookie値・URL内userinfo・Webhook URLのトークン部
    .replace(/((?:"authorization"|authorization)\s*[:=]\s*"?)(?:Basic|Digest|Bearer|Token|ApiKey|Api-Key|HMAC|Signature)\s+[^\s",}\]]+(?:\s*,\s*[A-Za-z_]+="[^"]*")*/gi, "$1***") // 判定64 ApiKey方式
    .replace(/\b((?:set-)?cookie\s*[:=]\s*)[^\n\r]+/gi, "$1***")
    .replace(/\b((?:set-cookie|cookie)[ \t]+)[^\n\r]+/gi, "$1***") // 判定64 Set-Cookie sessionid=…（コロンなし）
    .replace(/\b(sessionid\s*=\s*)[^\s;,}\]]+/gi, "$1***")
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\/\s@]+@/gi, "$1***@")
    .replace(/(discord(?:app)?\.com\/api\/webhooks\/\d+\/)[A-Za-z0-9_-]+/gi, "$1***")
    .replace(/(hooks\.slack\.com\/services\/)[A-Za-z0-9_\/-]+/gi, "$1***")
    // 判定63: 署名付きURLのクエリ資格情報（sig/key/auth等）
    .replace(/([?&](?:x-amz-signature|x-goog-signature|signature|sig|key|auth|code|otp|session|credential)=)[^&\s"',}\]]+/gi, "$1***")
    .replace(/("?(?:password|passwd|passcode|passphrase|secret|client_secret|api_key|apikey|access_token|refresh_token|id_token|auth_token|token|authorization|credential|private_key|secret_key)"?\s*[:=]\s*"?)[^\s",}\]]+/gi, "$1***")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer ***")
    // 判定61: ラベル付き秘密の「is／は／空白」形式（password is …／パスワードは…／APIキー: …）
    .replace(/\b((?:password|passwd|passphrase|passcode|api[\s_-]?key|access[\s_-]?token|refresh[\s_-]?token|secret(?:[\s_-]?key)?|token|credential)\s+(?:is\s+)?)(\S+)/gi, "$1***")
    .replace(/((?:パスワード|秘密鍵|APIキー|apiキー|トークン|認証情報|秘密情報)(?:は|が|[:：=]|\s+)\s*)(\S+)/g, "$1***")
    // 判定62: pwd/pass/auth/private key/秘密/認証コード等のラベル付き値
    .replace(/\b((?:pwd|pass|auth|private[\s_-]?key|secret[\s_-]?key|signing[\s_-]?secret|webhook[\s_-]?secret)\s*[:=]\s*"?)[^\s",}\]]+/gi, "$1***")
    .replace(/\b((?:private[\s_-]?key|signing[\s_-]?secret|webhook[\s_-]?secret)\s+(?:is\s+)?)(\S+)/gi, "$1***")
    .replace(/((?:秘密|認証コード|確認コード|検証コード|セキュリティコード|ワンタイムコード)(?:は|が|[:：=]|\s+)\s*)(\S+)/g, "$1***")
    // 判定63: OTP/TOTP/PIN/CVV等のラベル・空白区切りの秘密キー名・日本語の認証系ラベル
    .replace(/\b((?:otp|totp|pin|cvv|cvc|client_secret|aws_secret_access_key|secret_access_key)\s*[:=]\s*"?)[^\s",}\]]+/gi, "$1***")
    .replace(/\b((?:client_secret|encryption[\s_-]?key|master[\s_-]?key|ssh[\s_-]?key|license[\s_-]?key|activation[\s_-]?code|recovery[\s_-]?code|backup[\s_-]?code|mfa[\s_-]?code)\s+(?:is\s+)?)(\S+)/gi, "$1***")
    .replace(/\b((?:encryption[\s_-]?key|master[\s_-]?key|ssh[\s_-]?key|license[\s_-]?key|activation[\s_-]?code|recovery[\s_-]?code|backup[\s_-]?code|mfa[\s_-]?code)\s*[:=]\s*"?)[^\s",}\]]+/gi, "$1***")
    .replace(/((?:暗証番号|認証番号|ワンタイムパスワード|復旧コード|バックアップコード|秘密の質問の答え|母の旧姓|カード有効期限)(?:は|が|[:：=]|\s+)\s*)(\S+)/g, "$1***")
    // 判定64: api-key:/access-key:（api-version等の版表示は伏せない）
    .replace(/\b((?:api|access|secret|private|encryption|signing|master|client)[\s_-]?key\s*[:=]\s*"?)[^\s",}\]]+/gi, "$1***")
    // 判定64: OTP/PIN/CVV等のis・空白形式、verification code空白形式
    .replace(/\b((?:otp|totp|pin|cvv|cvc|verification[\s_-]?code|security[\s_-]?code)\s+(?:is\s+)?)(\S+)/gi, "$1***")
    .replace(/\b((?:verification[\s_-]?code|security[\s_-]?code)\s*[:=]\s*"?)[^\s",}\]]+/gi, "$1***")
    // 判定64: 日本語ラベル直結の英数字値（暗証番号1234／パスワード1234）
    .replace(/((?:暗証番号|パスワード|認証番号|ワンタイムパスワード|認証コード|確認コード)\s*)([A-Za-z0-9][A-Za-z0-9._~+\/-]*)/g, "$1***")
    // 判定66: 本人確認番号・セキュリティ回答のラベル付き値
    .replace(/((?:パスポート番号|運転免許証番号|健康保険証番号|年金番号|在留カード番号|マイナンバー)(?:は|が|[:：=]|\s+)\s*)(\S+)/g, "$1***")
    .replace(/\b((?:passport number|driver'?s? license(?: number)?|social security number|tax id|iban|security answer|mother'?s? maiden name)\s*(?:[:=]\s*|is\s+)?)(\S+)/gi, "$1***")
    // 判定67: リセット/ログイン/アクセス等のコードのラベル付き値（英語・日本語）
    .replace(/\b((?:reset|login|access|activation|magic|unlock|entry|door)[\s_-]?code\s*(?:[:=]\s*|is\s+)?)(\S+)/gi, "$1***")
    .replace(/((?:リセットコード|ログインコード|アクセスコード|解除コード|有効化コード)(?:は|が|[:：=]|\s+)\s*)(\S+)/g, "$1***")
    .replace(/\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|ghu_[A-Za-z0-9]{20,}|ghs_[A-Za-z0-9]{20,}|ghr_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|ASIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,}|ya29\.[A-Za-z0-9_-]{30,}|xapp-1-[A-Za-z0-9-]{20,})\b/g, "***") // 判定64 ASIA/ya29./xapp-1-
    // 判定61: 既知トークン形式（Stripe/GitLab/npm/PyPI/DigitalOcean/SendGrid/JWT）
    .replace(/\b(?:(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|whsec_[A-Za-z0-9]{16,}|glpat-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{30,}|pypi-[A-Za-z0-9_-]{16,}|dop_v1_[a-f0-9]{32,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|GOCSPX-[A-Za-z0-9_-]{10,}|shpat_[A-Za-z0-9]{16,}|sq0atp-[A-Za-z0-9_-]{10,}|lin_api_[A-Za-z0-9]{16,}|mfa\.[A-Za-z0-9_-]{20,}|\d{8,10}:[A-Za-z0-9_-]{35})\b/g, "***")); // 判定66 既知トークン形式の追加／判定77 汎用ラベル判定を最後に適用
}
/** 判定74: 役割キー単体のスカラー値（host:"山田太郎"等）も氏名として伏せる。
 * payment:"creditcard"等の決済・状態スカラーは対象外（容器配下だけ伏せる従来仕様）。 */
const ROLE_SCALAR_KEYS = new Set([
  "host","organizer","speaker","presenter","referee","passenger","rider","caregiver",
  "lessee","lessor","complainant","defendant","plaintiff","voter","installer",
  "technician","inspector","auditor","designer","developer","maintainer","contributor",
  "supervisor","candidate","approver","reviewer","assignee","reporter","nominee",
  "guardian","parent","spouse","child","mother","father","wife","husband","sister",
  "brother","daughter","son","neighbor","roommate","friend","colleague","boss",
  "landlord","tenant","doctor","nurse","patient","student","teacher","client",
  "beneficiary","applicant","registrant","guest","visitor","attendee","participant",
  "subscriber","follower","courier","driver","witness","guarantor","heir","executor",
  "trustee","borrower","lender","insured","policyholder","claimant","attorney",
  "remitter","depositor","sales_rep","in_charge","contact_window","representative",
  "director","founder","president","admin","moderator","operator","partner",
  "vendor","supplier","merchant","editor","creator","translator","photographer",
  "influencer","resident","citizen","shipper","consignor","payee","cardholder",
  // 判定75: 役割スカラー（delivery_person/salesperson等は氏名として伏せる）
  "delivery_person","salesperson","account_manager","support_agent","administrator",
  "referrer","agent","broker","affiliate","investor","shareholder","executive",
  "professor","lawyer","accountant","consultant","contractor","freelancer","streamer","youtuber",
  // 判定77: 容器・役割キーのスカラー値（seller/manager/family/invoice/holder等）。
  // payment:"creditcard"・card:"visa"・model:"ABC-123"等の決済・型番スカラーは対象外のまま。
  "seller","manager","family","invoice","holder","kin","relative",
]);
/** 判定77: スカラー値を氏名等として伏せるキーか（customer_data/wife_info等の
 * 容器接尾辞形、main_customer/customer_a等の修飾形も基底で判定する）。 */
export function isScalarPersonalRoot(nk: string, value?: unknown): boolean {
  // recipient_list:3等の件数表示は保持する（文字列の氏名一覧は伏せる）
  if (/_list$/.test(nk) && value !== undefined && typeof value !== "string") return false;
  let base = nk;
  for (let i = 0; i < 6; i++) {
    if (PERSONAL_CONTEXT_ROOTS.has(base) || ROLE_SCALAR_KEYS.has(base)) return true;
    if (/^(customer|buyer|purchaser|orderer|recipient|sender|receiver|addressee|consignee|user|member|account|contact|payer|owner|staff|employee|person|profile|identity)\d+$/.test(base)) return true;
    const stripped = base
      .replace(/\d+$/, "")
      .replace(/_(list|info|details|detail|profile|data|record|records)$/, "")
      .replace(/^(main|primary|sub|first|second|third|alternate|alternative|backup|lead|chief|head|senior|junior|former|current|new|old|other|another|additional|extra|my|our|your|their|his|her)_/, "")
      .replace(/^[a-z]_/, "")
      .replace(/_(main|primary|sub|first|second|third|alternate|backup)$/, "")
      .replace(/_[a-z]$/, "");
    if (stripped === base || stripped === "") break;
    base = stripped;
  }
  return PERSONAL_CONTEXT_ROOTS.has(base) || ROLE_SCALAR_KEYS.has(base);
}
function maskInner(value: unknown, inPersonalContext: boolean, depth=0, budget: MaskBudget = newMaskBudget()): unknown { if(depth>50 || !spendMaskNode(budget)) return "***"; // #304 深いネストで落ちない／判定75 DAG指数展開も予算で止める
  if (typeof value === "string") { let s=scrubFreeContactText(value); // #466/#717/#776 自由文メールも常時・Unicodeハイフン/連続/+81電話
    // 判定60: 個人文脈外でも〒付き郵便番号・カード番号様式（区切り付き／連続15・16桁）は伏せる。
    // JANコード等の13桁・一般の数字列は伏せない。氏名・住所ラベルは商品説明の誤伏せ回避のためPIIモードのみ。
    s=s.replace(new RegExp(`〒\\s?${D}{3}[-－ー\\s]?${D}{4}(?!${D})`,"g"),"〒***-****") // 判定62 〒100 0001形式／判定71 〒123ー4567（長音符区切り）
      .replace(new RegExp(`(?<!${D})${D}{4}[- .]${D}{4}[- .]${D}{4}[- .]${D}{4}(?!${D})|(?<!${D})${D}{4}[- .]${D}{6}[- .]${D}{5}(?!${D})|(?<!${D})${D}{4}[- .]${D}{6}[- .]${D}{4}(?!${D})|(?<!${D})${D}{15,16}(?!${D})`,"g"),"***")
      .replace(/(マイナンバー|口座番号|カード番号)(\s*[:：]?\s*)[0-9０-９][0-9０-９ -]{5,}[0-9０-９]/g,"$1$2***"); // 判定60 ラベル付き本人確認・金融番号
    if(inPersonalContext) s=s.replace(new RegExp(`〒\\s?${D}{3}[-－ー]?${D}{4}(?!${D})|(?<!${D})${D}{3}[-－ー]${D}{4}(?!${D})`,"g"),"***-****").replace(new RegExp(`(?<!${D})${D}{4}[- .]${D}{4}[- .]${D}{4}[- .]${D}{4}(?!${D})|(?<!${D})${D}{4}[- .]${D}{6}[- .]${D}{4}(?!${D})|(?<!${D})${D}{4}[- .]${D}{4}[- .]${D}{4}(?!${D})`,"g"),"***"); // #494/#562 カード（Diners 4-6-4含む）・マイナンバー様式
    return s; }
  // 判定77: Map/Set/Date/BigIntを空オブジェクト化させず、compactと変換形を統一する
  // （Map→[キー,値]配列、Set→配列、Date→ISO文字列/無効はnull、BigInt→文字列）。
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (value instanceof Map) {
    return [...value.entries()].map(([k, v]) => {
      if (typeof k !== "string") return [maskInner(k, inPersonalContext, depth + 1, budget), maskInner(v, inPersonalContext, depth + 1, budget)];
      const nk = normalizeKey(k);
      const outKey = scrubFreeContactText(k);
      const scalarRoot = isScalarPersonalRoot(nk, v) && (typeof v === "string" || typeof v === "number" || typeof v === "boolean" || typeof v === "bigint");
      const masked = scalarRoot || isPersonalKey(nk) || nk === "tracking_number" || (nk === "value" && inPersonalContext) || (inPersonalContext && isContextKeyNormalized(nk))
        ? maskValue(nk, v, 0, budget)
        : maskInner(v, inPersonalContext || isPersonalContextRoot(nk) || nk === "contact", depth + 1, budget);
      return [outKey, masked];
    });
  }
  if (value instanceof Set) return [...value.values()].map((v) => maskInner(v, inPersonalContext, depth + 1, budget));
  if (Array.isArray(value)) return value.map((v) => maskInner(v, inPersonalContext, depth+1, budget));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const nk = normalizeKey(k);
      const outKey=scrubFreeContactText(k).replace(/((?:氏名|名前|住所|電話番号|メールアドレス|宛名|お届け先|受取人|購入者)\s*[:：=]\s*)\S+/g,"$1***"); // #402/#466/#776/判定65 キー内の秘密・氏名ラベルも伏せる
      const scalarRoot = isScalarPersonalRoot(nk, v) && (typeof v === "string" || typeof v === "number" || typeof v === "boolean" || typeof v === "bigint"); // #664/判定61/74/77 文字列customer/host/seller等の役割・容器スカラーも伏せる（payment等の決済スカラーは伏せない）
      if (scalarRoot || isPersonalKey(nk) || nk==="tracking_number" || (nk==="value" && inPersonalContext) || (inPersonalContext && isContextKeyNormalized(nk))) { // #367
        setOwnKey(out, uniqueOutKey(out, outKey), maskValue(nk, v, 0, budget)); // #665/#861
      } else {
        setOwnKey(out, uniqueOutKey(out, outKey), maskInner(v, inPersonalContext || isPersonalContextRoot(nk) || nk==="contact", depth+1, budget)); // #861/判定61
      }
    }
    return out;
  }
  return value;
}

/** 個人情報らしいキーの値を伏せたコピーを返す（元のオブジェクトは変更しない）。 */
export function maskPersonalInfo<T>(value: T): T {
  return maskInner(value, false) as T;
}

/**
 * メールアドレス系キーを完全に伏せる（#85 get_shop既定）。
 * 部分表示でもドメイン等が残るため、アカウント情報では既定で一切出さない。
 */
export function hideEmailFields<T>(value: T): T {
  const budget = newMaskBudget(); // 判定75 共有参照DAGの指数展開を止める
  const walk = (v: unknown, depth: number, seen: Set<object>): unknown => {
    if (depth > 50 || !spendMaskNode(budget)) return "***"; // 判定76 深いネスト・循環で落ちない
    if (typeof v === "string") {
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim().normalize("NFKC"))) return "***"; // #717 login_id等でも値がメールなら伏せる（全角＠含む）
      // 判定77: 自由文に埋め込まれたメール（note:"contact taro@example.jp"）も伏せる
      return v.replace(FREE_EMAIL_RE, "***@***");
    }
    // 判定77: Map/Set/Date/BigIntを空オブジェクト化させずcompactと変換形を統一する
    if (typeof v === "bigint") return v.toString();
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
    if (v instanceof Map) {
      if (seen.has(v)) return "***";
      const next = new Set(seen); next.add(v);
      return [...v.entries()].map(([k, x]) => {
        if (typeof k !== "string") return [walk(k, depth + 1, next), walk(x, depth + 1, next)];
        const nk = normalizeKey(k);
        const isEmailKey = (isPersonalKey(nk) && /(mail|email|メール)/.test(nk)) || nk === "email" || nk === "mail_address" || nk === "e_mail" || nk === "mail";
        return [scrubFreeContactText(k), nk === "__proto__" ? maskValue(nk, x, 0, budget) : isEmailKey ? (x === null || x === undefined || x === "" ? x : "***") : walk(x, depth + 1, next)];
      });
    }
    if (v instanceof Set) {
      if (seen.has(v)) return "***";
      const next = new Set(seen); next.add(v);
      return [...v.values()].map((x) => walk(x, depth + 1, next));
    }
    if (Array.isArray(v)) {
      if (seen.has(v)) return "***";
      const next = new Set(seen); next.add(v);
      // 判定77: 通常マスキングでMapが[キー,値]配列化した後もメールキーの値を伏せる
      if (v.length === 2 && typeof v[0] === "string") {
        const nk = normalizeKey(v[0]);
        const isEmailKey = (isPersonalKey(nk) && /(mail|email|メール)/.test(nk)) || nk === "email" || nk === "mail_address" || nk === "e_mail" || nk === "mail";
        if (isEmailKey) return [scrubFreeContactText(v[0]), v[1] === null || v[1] === undefined || v[1] === "" ? v[1] : "***"];
        if (nk === "__proto__") return [v[0], maskValue(nk, v[1], 0, budget)];
      }
      return v.map((x) => walk(x, depth + 1, next));
    }
    if (v !== null && typeof v === "object") {
      if (seen.has(v)) return "***";
      const next = new Set(seen); next.add(v);
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        const nk = normalizeKey(k);
        // 判定76: キー自体がメールアドレスの場合も伏せる（値だけ伏せてもキーが残る）
        const outKey = scrubFreeContactText(k);
        setOwnKey(out, uniqueOutKey(out, outKey), nk === "__proto__" ? maskValue(nk, x, 0, budget)
          : isPersonalKey(nk) && /(mail|email|メール)/.test(nk) ? (x === null || x === undefined || x === "" ? x : "***")
          : nk === "email" || nk === "mail_address" || nk === "e_mail" || nk === "mail"
            ? (x === null || x === undefined || x === "" ? x : "***")
            : walk(x, depth + 1, next)); // #665
      }
      return out;
    }
    return v;
  };
  return walk(value, 0, new Set()) as T;
}
