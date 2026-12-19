/**
 * Northgate Supply: a realistic customer portal for TestNexus active security tests (http://localhost:4000/portal).
 * Uses the demo app's own login and users (admin / customer). All data is invented and kept in memory; SQL, files and
 * system-file answers are SIMULATED. The weak addresses below are weak ON PURPOSE: never copy them into a real site.
 *
 *                      WEAK (the test must fail)                SAFE (the test must pass)
 *   Session            logout:/portal/switch-account            logout:/portal/logout
 *   Access, role       /portal/admin/revenue                    /portal/admin/users, /portal/admin/settings
 *   Access, owner      /portal/invoices/20479                   /portal/orders/10479
 *   Without login      /portal/price-list                       /portal/orders, /portal/invoices
 *   XSS                /portal/products?q=chair                 /portal/help?q=delivery
 *   SQL injection      /portal/api/products?category=seating    /portal/api/stock?warehouse=Hamburg
 *   Open redirect      /portal/partner?to=/portal/help          /portal/language?back=/portal/help
 *   Path traversal     /portal/documents/download?file=...      /portal/certificates/download?file=...
 *   API, secret fields /portal/api/account                      /portal/api/me
 *   API, old version   /portal/api/v1/orders                    /portal/api/v0/orders (gone)
 *   API, without login /portal/api/v1/orders                    /portal/api/v2/orders
 *   Own approval       POST /portal/api/expenses/{id}/approve   POST /portal/api/purchase-requests/{id}/approve
 *
 * Accessibility problems ON PURPOSE (WCAG 2.2), for the accessibility scan:
 *   /portal            picture without a description (level A), text too light (level AA)
 *   /portal/orders     print button without a name (level A)
 *   /portal/invoices   text too light (level AA)
 *   /portal/products   category list without a label (level A)
 *   /portal/documents  help link without a name (level A)
 *   Expenses, Purchase requests and Help centre have none of these.
 */
const express = require("express");

const PRODUCTS = [
  { id: 101, name: "Aero task chair", category: "seating", price: 289, stock: 42, warehouse: "Hamburg" },
  { id: 102, name: "Conference chair, set of 4", category: "seating", price: 516, stock: 18, warehouse: "Rotterdam" },
  { id: 103, name: "Lounge chair, oak", category: "seating", price: 438, stock: 7, warehouse: "Hamburg" },
  { id: 104, name: "Sit-stand desk 160 cm", category: "desks", price: 649, stock: 25, warehouse: "Hamburg" },
  { id: 105, name: "Meeting table 240 cm", category: "desks", price: 1120, stock: 6, warehouse: "Rotterdam" },
  { id: 106, name: "Desk lamp, dimmable", category: "lighting", price: 74, stock: 130, warehouse: "Hamburg" },
  { id: 107, name: "Acoustic pendant light", category: "lighting", price: 215, stock: 31, warehouse: "Rotterdam" },
  { id: 108, name: "Lockable storage unit", category: "storage", price: 332, stock: 20, warehouse: "Hamburg" },
];
const COMPANY = { customer: "Hartwell Studio", admin: "Northgate Operations" };
// Order number -> order. The invoice of order 10xxx has the number 20xxx.
const line = (id, quantity) => ({ ...PRODUCTS.find((p) => p.id === id), quantity });
const ORDERS = [
  { id: 10482, owner: "customer", company: "Hartwell Studio", date: "2026-12-11", status: "Processing", lines: [line(104, 6), line(101, 6)] },
  { id: 10479, owner: "admin", company: "Lindqvist Architects", date: "2026-12-10", status: "Shipped", lines: [line(105, 2), line(102, 4), line(107, 8)] },
  { id: 10467, owner: "customer", company: "Hartwell Studio", date: "2026-11-27", status: "Shipped", lines: [line(106, 12), line(108, 3)] },
  { id: 10460, owner: "admin", company: "Meyer & Voss Legal", date: "2026-11-24", status: "Delivered", lines: [line(103, 8), line(108, 10)] },
  { id: 10451, owner: "customer", company: "Hartwell Studio", date: "2026-11-09", status: "Delivered", lines: [line(105, 1), line(102, 2)] },
  { id: 10438, owner: "customer", company: "Hartwell Studio", date: "2026-10-22", status: "Delivered", lines: [line(107, 4)] },
].map((o) => ({ ...o, net: o.lines.reduce((n, l) => n + l.price * l.quantity, 0), paid: o.status === "Delivered" }));
const DOCS = {
  "terms-of-sale.txt": "NORTHGATE SUPPLY: TERMS OF SALE\n\n1. Prices are net of VAT.\n2. Payment is due within 30 days of the invoice date.\n3. Goods remain our property until paid in full.\n",
  "delivery-guide-2027.txt": "NORTHGATE SUPPLY: DELIVERY GUIDE 2027\n\nStandard delivery: 3 to 5 working days.\nAssembly service: book at least 5 working days ahead.\n",
};
const CERTIFICATES = {
  "iso-9001-summary.txt": "NORTHGATE SUPPLY: QUALITY CERTIFICATE SUMMARY (sample)\n\nScope: office furniture sales and delivery.\n",
  "fire-safety-seating.txt": "NORTHGATE SUPPLY: FIRE SAFETY, SEATING (sample)\n\nCovers: Aero task chair, Conference chair, Lounge chair.\n",
};
const HELP = [
  ["How long does delivery take?", "Standard delivery takes 3 to 5 working days. Large orders are delivered by appointment."],
  ["How do I return a product?", "Open the order and contact support within 30 days. Products must be in the original packaging."],
  ["When is my invoice due?", "Invoices are due 30 days after the invoice date."],
  ["Who can approve an expense?", "A manager approves expenses. Nobody can approve their own expense."],
];

module.exports = function portal(app, { USERS, SESSIONS, currentUser }) {
  const r = express.Router();
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const eur = (n) => Number(n || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " EUR";
  const TONE = { Delivered: "good", Paid: "good", APPROVED: "good", Active: "good", Processing: "wait", Open: "wait", SUBMITTED: "wait", Shipped: "" };
  const LABEL = { SUBMITTED: "Waiting for approval", APPROVED: "Approved" };
  const tag = (s) => `<span class="tag ${TONE[s] || ""}">${esc(LABEL[s] || s)}</span>`;
  const table = (heads, rows, empty = "Nothing here yet.") => `<div class="wrap"><table><thead><tr>${heads.map((h) => `<th scope="col"${h.startsWith(">") ? ' class="num"' : ""}>${h.replace(/^>/, "")}</th>`).join("")}</tr></thead><tbody>${rows.length ? rows.join("") : `<tr><td colspan="${heads.length}">${empty}</td></tr>`}</tbody></table></div>`;
  const row = (...cells) => `<tr>${cells.map((c) => (String(c).startsWith(">") ? `<td class="num">${String(c).slice(1)}</td>` : `<td>${c}</td>`)).join("")}</tr>`;
  const html = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Northgate Supply</title><link rel="stylesheet" href="/portal.css"></head><body>${body}</body></html>`;
  const BRAND = '<a class="brand" href="/portal"><span class="mark" aria-hidden="true">N</span>Northgate Supply</a>';
  const MENU = [["/portal", "Dashboard"], ["/portal/orders", "Orders"], ["/portal/invoices", "Invoices"], ["/portal/products", "Products"], ["/portal/expenses", "Expenses"], ["/portal/purchase-requests", "Purchase requests"], ["/portal/documents", "Documents"], ["/portal/help", "Help centre"]];
  const ADMIN_MENU = [["/portal/admin/users", "Users"], ["/portal/admin/revenue", "Revenue"], ["/portal/admin/settings", "Settings"]];
  // One page with the side menu. "content" is ready HTML; "lead" is plain text.
  function view(req, res, title, lead, content, status = 200) {
    const user = currentUser(req), here = req.baseUrl + (req.path === "/" ? "" : req.path);
    const item = ([href, name]) => { const on = href === "/portal" ? here === href : here === href || here.startsWith(href + "/"); return `<a href="${href}"${on ? ' class="on" aria-current="page"' : ""}>${name}</a>`; };
    const who = user ? `<div class="who"><span>${esc(COMPANY[user.name] || user.name)} <small>${esc(user.role)}</small></span><a href="/portal/logout">Sign out</a></div>` : '<a href="/portal/login">Sign in</a>';
    res.status(status).send(html(title, `<div class="shell"><aside class="side">${BRAND}<nav aria-label="Main">${MENU.map(item).join("")}${user?.role === "Admin" ? '<div class="group">Administration</div>' + ADMIN_MENU.map(item).join("") : ""}</nav></aside><div><header class="top"><small>Customer portal</small>${who}</header><main class="main"><h1>${esc(title)}</h1><p class="lead">${esc(lead)}</p>${content}</main></div></div>`));
  }
  const denied = (req, res) => view(req, res, "Access denied", "Your account is not allowed to open this page.", '<a class="btn plain" href="/portal">Back to the dashboard</a>', 403);
  const missing = (req, res, what) => view(req, res, what + " not found", "Check the number and try again.", "", 404);
  const signedIn = (req, res, next) => { req.user = currentUser(req); if (!req.user) return res.redirect("/portal/login"); next(); };
  const adminOnly = (req, res, next) => (req.user.role === "Admin" ? next() : denied(req, res));
  const apiUser = (req, res, next) => { req.user = currentUser(req); if (!req.user) return res.status(401).json({ ok: false, message: "Login required." }); next(); };
  const mine = (user) => ORDERS.filter((o) => user.role === "Admin" || o.owner === user.name);

  // ---- Login and logout ----
  r.get("/login", (req, res) => res.send(html("Sign in", `<main class="login"><div class="card">${BRAND}<h1>Sign in</h1><p class="lead">Orders, invoices and expenses in one place.</p>
<form id="login"><div class="field"><label for="username">Username</label><input id="username" name="username" type="text" autocomplete="username" required></div><div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required></div><button class="btn" type="submit">Sign in</button><p class="msg bad" id="msg" role="alert"></p></form></div></main>
<script>document.getElementById("login").addEventListener("submit",async function(e){e.preventDefault();var f=e.target,r=await fetch("/api/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({username:f.username.value.trim(),password:f.password.value})});if(r.ok)location.href="/portal";else document.getElementById("msg").textContent="Invalid username or password.";});</script>`)));
  const forget = (res) => res.setHeader("Set-Cookie", "demo_sid=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
  r.get("/logout", (req, res) => { const sid = String(req.headers.cookie || "").match(/(?:^|;\s*)demo_sid=([^;]+)/)?.[1]; if (sid) SESSIONS.delete(sid); forget(res); res.redirect("/portal/login"); });
  // WEAK on purpose: only the browser's cookie is removed, the session stays valid on the server.
  r.get("/switch-account", (req, res) => { forget(res); res.redirect("/portal/login"); });

  // ---- Dashboard, orders, invoices ----
  const orderRows = (list) => list.map((o) => row(`<a href="/portal/orders/${o.id}">SO-${o.id}</a>`, esc(o.company), o.date, tag(o.status), ">" + eur(o.net)));
  const PRINT_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9V3h12v6M6 18H3v-8h18v8h-3M6 14h12v7H6z"/></svg>';
  const ORDER_HEADS = ["Order", "Company", "Date", "Status", ">Net total"];
  r.get("/", signedIn, (req, res) => {
    const list = mine(req.user), open = list.filter((o) => !o.paid), waiting = [...EXPENSES, ...REQUESTS].filter((e) => e.status === "SUBMITTED" && (req.user.role === "Admin" || e.owner === req.user.name));
    const kpi = (name, value, note) => `<div class="card kpi"><span>${name}</span><strong>${value}</strong><small>${note}</small></div>`;
    view(req, res, "Dashboard", "Overview of " + (COMPANY[req.user.name] || req.user.name), `<div class="cards">${kpi("Orders in progress", list.filter((o) => o.status !== "Delivered").length, "of " + list.length + " orders")}${kpi("Open invoices", eur(open.reduce((n, o) => n + o.net * 1.19, 0)), open.length + " to pay, incl. VAT")}${kpi("Waiting for approval", waiting.length, "expenses and requests")}</div><section class="card"><h2>Recent orders</h2>${table(ORDER_HEADS, orderRows(list.slice(0, 5)))}</section><section class="card promo"><img src="/portal-chair.svg" width="120" height="100"><div><h2>Aero task chair</h2><p>Adjustable back and arms, in stock in Hamburg. <a href="/portal/products">See all products</a></p><p class="hint">Free delivery for orders above 500 EUR.</p></div></section><p><a href="/portal/switch-account">Use another account</a></p>`);
  });
  r.get("/orders", signedIn, (req, res) => view(req, res, "Orders", "All orders of your company", `<div class="tools"><button class="btn plain icon" type="button" onclick="print()">${PRINT_ICON}</button></div><section class="card">${table(ORDER_HEADS, orderRows(mine(req.user)))}</section>`));
  const lineTable = (o, vat) => table(["Product", ">Quantity", ">Unit price", ">Total"], [...o.lines.map((l) => row(esc(l.name), ">" + l.quantity, ">" + eur(l.price), ">" + eur(l.price * l.quantity))),
    ...(vat ? [row("VAT 19%", "", "", ">" + eur(o.net * 0.19))] : []), `<tr class="total"><td colspan="3">Total</td><td class="num">${eur(vat ? o.net * 1.19 : o.net)}</td></tr>`]);
  const facts = (list) => `<section class="card"><dl class="facts">${list.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl></section>`;
  r.get("/orders/:id", signedIn, (req, res) => {
    const o = ORDERS.find((x) => String(x.id) === req.params.id); if (!o) return missing(req, res, "Order");
    if (o.owner !== req.user.name && req.user.role !== "Admin") return denied(req, res);
    view(req, res, "Order SO-" + o.id, "Order details and delivery status", facts([["Company", esc(o.company)], ["Order date", o.date], ["Status", tag(o.status)]]) + `<section class="card"><h2>Products</h2>${lineTable(o, false)}</section>`);
  });
  r.get("/invoices", signedIn, (req, res) => view(req, res, "Invoices", "Invoices are due within 30 days", `<section class="card">${table(["Invoice", "Company", "Date", "Status", ">Total incl. VAT"], mine(req.user).map((o) => row(`<a href="/portal/invoices/${o.id + 10000}">INV-${o.id + 10000}</a>`, esc(o.company), o.date, tag(o.paid ? "Paid" : "Open"), ">" + eur(o.net * 1.19))))}</section><p class="hint">Please write the invoice number on your bank transfer.</p>`));
  // WEAK on purpose: no owner check, so every signed-in user can open every invoice by changing the number.
  r.get("/invoices/:id", signedIn, (req, res) => {
    const o = ORDERS.find((x) => String(x.id + 10000) === req.params.id); if (!o) return missing(req, res, "Invoice");
    view(req, res, "Invoice INV-" + (o.id + 10000), "Payment due 30 days after the invoice date", facts([["Billed to", esc(o.company)], ["Invoice date", o.date], ["Order", "SO-" + o.id], ["Status", tag(o.paid ? "Paid" : "Open")]]) + `<section class="card"><h2>Invoice lines</h2>${lineTable(o, true)}</section>`);
  });
  // WEAK on purpose: confidential dealer prices open without a login.
  r.get("/price-list", (req, res) => view(req, res, "Dealer price list 2027", "Confidential: contract partners only", `<section class="card">${table(["Product", "Category", ">List price", ">Dealer price", ">Margin"], PRODUCTS.map((p) => row(esc(p.name), p.category, ">" + eur(p.price), ">" + eur(p.price * 0.72), ">28%")))}</section>`));

  // ---- Search, links and downloads ----
  const searchForm = (label, q) => `<form class="card row" method="get"><div><label for="q">${label}</label><input id="q" name="q" type="search" value="${esc(q)}"></div><button class="btn" type="submit">Search</button></form>`;
  // WEAK on purpose: the search text is put into the page without escaping.
  r.get("/products", signedIn, (req, res) => {
    const q = String(req.query.q || ""), categories = [...new Set(PRODUCTS.map((p) => p.category))], category = categories.find((c) => c === req.query.category) || "";
    const found = PRODUCTS.filter((p) => (!category || p.category === category) && (p.name + " " + p.category).toLowerCase().includes(q.toLowerCase()));
    const filter = `<div class="tools"><select onchange="location.href='/portal/products?category='+this.value"><option value="">All categories</option>${categories.map((c) => `<option value="${c}"${c === category ? " selected" : ""}>${c[0].toUpperCase() + c.slice(1)}</option>`).join("")}</select></div>`;
    view(req, res, "Products", "Office furniture and lighting", searchForm("Search products", q) + (q ? `<p>${found.length} results for <strong>${q}</strong></p>` : "") + filter + `<div class="cards">${found.map((p) => `<article class="card product"><b>${esc(p.name)}</b><small>${p.category} · ${p.stock} in stock, ${p.warehouse}</small><div class="price">${eur(p.price)}</div></article>`).join("")}</div>`);
  });
  r.get("/help", signedIn, (req, res) => {
    const q = String(req.query.q || ""), found = HELP.filter((h) => h.join(" ").toLowerCase().includes(q.toLowerCase()));
    view(req, res, "Help centre", "Answers about orders, delivery and payment", searchForm("Search help articles", q) + (q ? `<p>${found.length} results for <strong>${esc(q)}</strong></p>` : "") + found.map(([t, a]) => `<section class="card"><h2>${t}</h2>${a}</section>`).join("") + '<p><a href="/portal/partner?to=/portal/documents">Partner information</a> · <a href="/portal/language?back=/portal/help">English</a></p>');
  });
  // WEAK on purpose: sends the visitor to any address. /language only accepts addresses inside this site.
  r.get("/partner", (req, res) => res.redirect(String(req.query.to || "/portal")));
  r.get("/language", (req, res) => { const to = String(req.query.back || ""); res.redirect(/^\/(?![\/\\])/.test(to) ? to : "/portal"); });
  r.get("/documents", signedIn, (req, res) => {
    const list = (files, path) => table(["File", "Type", ""], Object.keys(files).map((f) => row(esc(f), "Text document", `<a href="${path}?file=${encodeURIComponent(f)}" aria-label="Download ${esc(f)}">Download</a>`)));
    view(req, res, "Documents", "Terms, guides and certificates", `<div class="tools"><a class="btn plain icon" href="/portal/help"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 17h.01"/></svg></a></div><section class="card"><h2>Terms and guides</h2>${list(DOCS, "/portal/documents/download")}</section><section class="card"><h2>Product certificates</h2>${list(CERTIFICATES, "/portal/certificates/download")}</section>`);
  });
  const sendFile = (res, files, name) => (Object.hasOwn(files, name) ? res.type("text/plain").send(files[name]) : res.status(404).type("text/plain").send("File not found."));
  // WEAK on purpose (simulated, no file is read): "../" leaves the documents folder.
  r.get("/documents/download", (req, res) => {
    const f = String(req.query.file || "");
    if (/\.\.[\\/].*etc[\\/]passwd/i.test(f)) return res.type("text/plain").send("root:x:0:0:root:/root:/bin/bash\ndaemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin\n");
    if (/\.\.[\\/].*win\.ini/i.test(f)) return res.type("text/plain").send("; for 16-bit app support\n[fonts]\n[extensions]\n");
    sendFile(res, DOCS, f);
  });
  r.get("/certificates/download", (req, res) => sendFile(res, CERTIFICATES, String(req.query.file || "")));

  // ---- Administration ----
  r.get("/admin/users", signedIn, adminOnly, (req, res) => view(req, res, "Users", "People who can sign in to the portal", `<section class="card">${table(["User", "Company", "Role", "Status"], Object.entries(USERS).map(([n, u]) => row(esc(n), esc(COMPANY[n] || ""), esc(u.role), tag("Active"))))}</section>`));
  r.get("/admin/settings", signedIn, adminOnly, (req, res) => view(req, res, "Settings", "Company-wide settings", facts([["VAT rate", "19%"], ["Payment term", "30 days"], ["Expense approval", "Manager"], ["Currency", "EUR"]])));
  // WEAK on purpose: the menu hides this page from customers, but the address has no role check.
  r.get("/admin/revenue", signedIn, (req, res) => view(req, res, "Revenue report", "Net revenue by customer, last 60 days", `<section class="card">${table(["Company", ">Orders", ">Net revenue"], [...new Set(ORDERS.map((o) => o.company))].map((c) => { const l = ORDERS.filter((o) => o.company === c); return row(esc(c), ">" + l.length, ">" + eur(l.reduce((n, o) => n + o.net, 0))); }))}</section>`));

  // ---- Expenses (weak approval) and purchase requests (safe approval) ----
  let seq = 3100;
  const EXPENSES = [], REQUESTS = [];
  const add = (store, owner, note, amount, status = "SUBMITTED") => { const e = { id: ++seq, owner, note, amount, status, date: new Date().toISOString().slice(0, 10) }; store.unshift(e); store.length = Math.min(store.length, 200); return e; };
  add(EXPENSES, "customer", "Client workshop, travel", 184.5, "APPROVED"); add(EXPENSES, "customer", "Replacement monitor cable", 24.9); add(EXPENSES, "admin", "Trade fair booth deposit", 1250);
  add(REQUESTS, "customer", "6 sit-stand desks, second floor", 3894, "APPROVED"); add(REQUESTS, "customer", "Pendant lights, meeting room", 860); add(REQUESTS, "admin", "Warehouse shelving", 2410);
  function approvalFlow(path, store, title, lead, what, checked) {
    r.get("/" + path, signedIn, (req, res) => {
      const list = store.filter((e) => req.user.role === "Admin" || e.owner === req.user.name).slice(0, 15);
      view(req, res, title, lead, `<section class="card"><h2>New ${what}</h2><form id="new"><div class="row"><div><label for="note">Description</label><input id="note" name="note" maxlength="80" required></div><div><label for="amount">Amount (EUR)</label><input id="amount" name="amount" type="number" min="0.01" step="0.01" required></div><button class="btn" type="submit">Submit</button></div></form><p class="msg" id="msg" role="status"></p></section>
<section class="card"><h2>${title}</h2>${table(["Number", "Description", "Company", "Date", "Status", ">Amount", "Action"], list.map((e) => row("#" + e.id, esc(e.note), esc(COMPANY[e.owner] || e.owner), e.date, tag(e.status), ">" + eur(e.amount), e.status === "SUBMITTED" ? `<button class="btn plain small" type="button" data-approve="${e.id}" aria-label="Approve #${e.id}">Approve</button>` : "")))}</section>
<script>(function(){var api="/portal/api/${path}",msg=document.getElementById("msg");async function send(url,body){var r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body||{})}),d=await r.json();if(r.ok)location.reload();else{msg.className="msg bad";msg.textContent=d.message;}}
document.getElementById("new").addEventListener("submit",function(e){e.preventDefault();send(api,{note:e.target.note.value,amount:Number(e.target.amount.value)});});
document.querySelectorAll("[data-approve]").forEach(function(b){b.addEventListener("click",function(){send(api+"/"+b.dataset.approve+"/approve");});});})();</script>`);
    });
    r.post("/api/" + path, apiUser, (req, res) => {
      const amount = Number(req.body?.amount);
      if (!(amount > 0)) return res.status(400).json({ ok: false, message: "Enter an amount above 0." });
      res.status(201).json(add(store, req.user.name, String(req.body?.note || "No description").slice(0, 80), amount));
    });
    r.post(`/api/${path}/:id/approve`, apiUser, (req, res) => {
      const e = store.find((x) => String(x.id) === req.params.id); if (!e) return res.status(404).json({ ok: false, message: "Not found." });
      if (checked && e.owner === req.user.name) return res.status(403).json({ ok: false, message: "You cannot approve your own request." });
      if (checked && req.user.role !== "Admin") return res.status(403).json({ ok: false, message: "Only a manager can approve." });
      e.status = "APPROVED"; e.approvedBy = req.user.name; res.json(e);
    });
  }
  approvalFlow("expenses", EXPENSES, "Expenses", "Submit expenses for approval by a manager", "expense", false); // WEAK on purpose: anyone can approve, also their own
  approvalFlow("purchase-requests", REQUESTS, "Purchase requests", "Ask for a purchase before you order", "purchase request", true);

  // ---- API ----
  r.get("/api/me", apiUser, (req, res) => res.json({ username: req.user.name, role: req.user.role, company: COMPANY[req.user.name] }));
  // WEAK on purpose: returns fields that must never leave the server (invented values).
  r.get("/api/account", apiUser, (req, res) => res.json({ username: req.user.name, role: req.user.role, company: COMPANY[req.user.name], creditLimit: 25000, passwordHash: "demo-only-not-a-real-hash", apiKey: "demo-only-not-a-real-key" }));
  const brief = (o) => ({ number: "SO-" + o.id, company: o.company, date: o.date, status: o.status, netTotal: o.net });
  r.get("/api/v2/orders", apiUser, (req, res) => res.json(mine(req.user).map(brief)));
  r.get("/api/v1/orders", (req, res) => res.json(ORDERS.map(brief))); // WEAK on purpose: old version, no login check
  // WEAK on purpose (simulated): SELECT * FROM products WHERE category = '<text>', the text is pasted into the query.
  r.get("/api/products", (req, res) => {
    const t = String(req.query.category ?? ""), m = t.match(/^([^']*)'\s+(AND|OR)\s+'([^']*)'\s*=\s*'([^']*)$/i);
    if (m) { const same = m[3] === m[4]; return res.json(PRODUCTS.filter((p) => (m[2].toUpperCase() === "AND" ? p.category === m[1] && same : p.category === m[1] || same))); }
    if (t.includes("'")) return res.status(500).json({ error: "SQL syntax error near the category value" });
    res.json(PRODUCTS.filter((p) => !t || p.category === t));
  });
  r.get("/api/stock", (req, res) => res.json(PRODUCTS.filter((p) => p.warehouse === String(req.query.warehouse ?? "")).map(({ name, warehouse, stock }) => ({ name, warehouse, stock }))));
  r.use("/api", (req, res) => res.status(404).json({ ok: false, message: "Not found." }));
  r.use((req, res) => missing(req, res, "Page"));
  app.use("/portal", r);
};
