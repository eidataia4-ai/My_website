const $ = s => document.querySelector(s);
const categoriesList = ["الكل","ألبان وأجبان","مخبوزات","خضروات وفواكه","منظفات","عصائر ومشروبات","مواد غذائية"];
let products=[], activeCategory="الكل", cart=JSON.parse(localStorage.getItem("kh-cart")||"[]"), selectedWeight=null, currentUser=null;
const money = n => Number(n||0).toFixed(2)+" ج.م";
function toast(msg){const t=$("#toast");t.textContent=msg;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2400)}
function show(id){$("#"+id).classList.add("show")} function hide(id){$("#"+id).classList.remove("show")}
document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>hide(b.dataset.close));
function saveCart(){localStorage.setItem("kh-cart",JSON.stringify(cart));renderCart()}
function unitPrice(p){return p.sale_unit==="gram"?Number(p.price)*1000:Number(p.price)}
function priceLabel(p){if(p.sale_unit==="piece")return money(p.price)+" / قطعة";return money(unitPrice(p))+" / كيلو"}
function renderCategories(){ $("#categories").innerHTML=categoriesList.map(c=>`<button class="category ${c===activeCategory?"active":""}" data-cat="${c}">${c}</button>`).join("");document.querySelectorAll("[data-cat]").forEach(b=>b.onclick=()=>{activeCategory=b.dataset.cat;renderCategories();renderProducts()})}
function renderProducts(){const q=$("#search").value.trim().toLowerCase();const list=products.filter(p=>(activeCategory==="الكل"||p.category===activeCategory)&&(!q||p.name.toLowerCase().includes(q)||p.category.includes(q)));$("#productGrid").innerHTML=list.length?list.map(p=>`<article class="product-card"><div class="product-image">${p.image_data?`<img src="${p.image_data}" alt="">`:"✦"}</div><div class="product-info"><small>${p.category}</small><h3>${p.name}</h3><p>${p.description||"منتج من اختيار خالد حسن"}</p><div class="price-row"><span class="price">${priceLabel(p)}</span><button class="add" data-add="${p.id}">أضف +</button></div></div></article>`).join(""):'<div class="empty">لا توجد منتجات مطابقة.</div>';document.querySelectorAll("[data-add]").forEach(b=>b.onclick=()=>addProduct(Number(b.dataset.add)))}
async function loadProducts(){try{const r=await fetch("/api/products");products=await r.json();renderCategories();renderProducts()}catch{$("#productGrid").innerHTML='<div class="empty">تعذر الاتصال بالمتجر، حاول تحديث الصفحة.</div>'}}
function addProduct(id){const p=products.find(x=>x.id===id);if(!p)return;if(p.sale_unit==="piece"){cart.push({key:crypto.randomUUID(),productId:id,name:p.name,quantity:1,unit:"piece",unitPrice:Number(p.price),lineTotal:Number(p.price)});saveCart();toast("تمت الإضافة للسلة")}else{selectedWeight=p;$("#weightTitle").textContent=p.name+" — "+priceLabel(p);$("#gramsInput").value="";$("#amountInput").value="";$("#weightPreview").textContent="اكتب الوزن أو المبلغ";show("weightModal")}}
function updateWeightPreview(source){if(!selectedWeight)return;const perKg=unitPrice(selectedWeight);let g=Number($("#gramsInput").value),a=Number($("#amountInput").value);if(source==="g"&&g>0){a=g/1000*perKg;$("#amountInput").value=a.toFixed(2)}else if(source==="a"&&a>0){g=a/perKg*1000;$("#gramsInput").value=Math.round(g)}$("#weightPreview").textContent=g>0&&a>0?`الوزن التقريبي: ${Math.round(g)} جرام — السعر: ${money(a)}`:"اكتب الوزن أو المبلغ"}
$("#gramsInput").oninput=()=>updateWeightPreview("g");$("#amountInput").oninput=()=>updateWeightPreview("a");
$("#weightAdd").onclick=()=>{const grams=Number($("#gramsInput").value),amount=Number($("#amountInput").value);if(!(grams>0)||!(amount>0)){toast("اكتب وزن أو مبلغ صحيح");return}cart.push({key:crypto.randomUUID(),productId:selectedWeight.id,name:selectedWeight.name,unit:"weight",grams:Math.round(grams),amountEGP:Number(amount.toFixed(2)),unitPrice:unitPrice(selectedWeight),lineTotal:Number(amount.toFixed(2))});saveCart();hide("weightModal");toast("تمت الإضافة للسلة")};
function renderCart(){const count=cart.reduce((s,x)=>s+(x.quantity||1),0);$("#cartCount").textContent=count;$("#cartItems").innerHTML=cart.length?cart.map(x=>`<div class="cart-line"><div><b>${x.name}</b><small>${x.unit==="piece"?x.quantity+" قطعة":x.grams+" جرام"}</small><small>${money(x.lineTotal)}</small></div><div class="qty">${x.unit==="piece"?`<button data-dec="${x.key}">−</button><b>${x.quantity}</b><button data-inc="${x.key}">+</button>`:""}<button data-del="${x.key}">×</button></div></div>`).join(""):'<div class="empty">السلة فارغة</div>';$("#cartTotal").textContent=money(cart.reduce((s,x)=>s+x.lineTotal,0));document.querySelectorAll("[data-inc]").forEach(b=>b.onclick=()=>changeQty(b.dataset.inc,1));document.querySelectorAll("[data-dec]").forEach(b=>b.onclick=()=>changeQty(b.dataset.dec,-1));document.querySelectorAll("[data-del]").forEach(b=>b.onclick=()=>{cart=cart.filter(x=>x.key!==b.dataset.del);saveCart()})}
function changeQty(key,d){const x=cart.find(i=>i.key===key);if(!x)return;x.quantity=Math.max(1,Math.min(99,x.quantity+d));x.lineTotal=x.quantity*x.unitPrice;saveCart()}
$("#cartOpen").onclick=()=>{renderCart();show("cartModal")};$("#loginOpen").onclick=()=>show("loginModal");$("#search").oninput=renderProducts;
$("#sendCode").onclick=async()=>{const phone=$("#loginPhone").value;$("#loginMsg").textContent="جاري إرسال الكود...";const r=await fetch("/api/auth/send-code",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({phone})});const d=await r.json();$("#loginMsg").textContent=d.message||d.error||"";if(r.ok)$("#verifyArea").hidden=false};
$("#verifyCode").onclick=async()=>{const phone=$("#loginPhone").value,code=$("#loginCode").value;const r=await fetch("/api/auth/verify",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({phone,code})});const d=await r.json();$("#loginMsg").textContent=d.error||"تم تسجيل الدخول";if(r.ok){currentUser=d.user;hide("loginModal");toast("أهلاً بيك في خالد حسن")}};
async function submitOrder(channel){
 if(!cart.length){toast("السلة فارغة");return}
 const waTab=channel==="whatsapp"?window.open("about:blank","_blank"):null;
 const me=await fetch("/api/auth/me");
 if(!me.ok){if(waTab&&!waTab.closed)waTab.close();hide("cartModal");show("loginModal");toast("سجّل دخولك قبل تأكيد الطلب");return}
 const name=$("#customerName").value.trim(),address=$("#address").value.trim();
 if(name.length<2||address.length<5){$("#checkoutMsg").textContent="اكتب اسمك وعنوان التوصيل بالتفصيل أولاً.";return}
 const payload={customerName:name,address,notes:$("#notes").value,whatsappOptIn:$("#waOptIn").checked,items:cart.map(x=>({productId:x.productId,quantity:x.quantity,grams:x.grams,amountEGP:x.unit==="weight"?x.amountEGP:undefined}))};
 const buttons=[$("#checkoutSite"),$("#checkoutWhatsApp")];buttons.forEach(x=>x.disabled=true);
 $("#checkoutMsg").textContent="جاري تسجيل الطلب...";
 try{
  const r=await fetch("/api/orders",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
  const d=await r.json();if(!r.ok)throw new Error(d.error||"تعذر إتمام الطلب");
  const number=d.orderNumber;
  const lines=cart.map(x=>"- "+x.name+" ("+(x.unit==="piece"?x.quantity+" قطعة":x.grams+" جرام")+") = "+money(x.lineTotal)).join("\n");
  const message="طلب جديد - سوبر ماركت خالد حسن\nرقم الطلب: "+number+"\nالاسم: "+name+"\nهاتف العميل: "+(currentUser?.phone||"غير متاح")+"\nالعنوان: "+address+"\n\nالمنتجات:\n"+lines+"\n\nالإجمالي: "+money(d.total)+"\nملاحظات: "+($("#notes").value.trim()||"لا يوجد");
  cart=[];saveCart();$("#checkoutMsg").textContent="تم إرسال طلبك بنجاح إلى المتجر. رقم الطلب: "+number;toast("تم إرسال الطلب بنجاح ✓");
  if(channel==="whatsapp"){
   const url="https://wa.me/201115248771?text="+encodeURIComponent(message);
   if(waTab&&!waTab.closed)waTab.location.href=url;else window.open(url,"_blank","noopener");
   $("#checkoutMsg").textContent+=" وتم تجهيز رسالة واتساب للمتجر؛ اضغط إرسال داخل واتساب.";
  }
  setTimeout(()=>hide("cartModal"),channel==="whatsapp"?6500:4000);
 }catch(e){if(waTab&&!waTab.closed)waTab.close();$("#checkoutMsg").textContent=e.message||"حدث خطأ أثناء تسجيل الطلب."}
 finally{buttons.forEach(x=>x.disabled=false)}
}
$("#checkoutSite").onclick=()=>submitOrder("site");
$("#checkoutWhatsApp").onclick=()=>submitOrder("whatsapp");
loadProducts();renderCart();