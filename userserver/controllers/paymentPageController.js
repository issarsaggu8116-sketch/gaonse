import axios from "axios";
import crypto from "crypto";
import qs from "qs";
import { Payment } from "../models/paymentModel.js";
import { Wallet } from "../models/walletModel.js";

const isUAT = () => process.env.PHONEPE_ENV === "UAT";

const getPhonePeOAuthUrl = () =>
  isUAT()
    ? "https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token"
    : "https://api.phonepe.com/apis/identity-manager/v1/oauth/token";

const getPhonePeCheckoutUrl = () =>
  isUAT()
    ? "https://api-preprod.phonepe.com/apis/pg-sandbox/checkout/v2/pay"
    : "https://api.phonepe.com/apis/pg/checkout/v2/pay";

const getPhonePeStatusUrl = (transactionId) =>
  isUAT()
    ? `https://api-preprod.phonepe.com/apis/pg-sandbox/checkout/v2/order/${encodeURIComponent(transactionId)}/status`
    : `https://api.phonepe.com/apis/pg/checkout/v2/order/${encodeURIComponent(transactionId)}/status`;

const getBaseUrl = (req) => {
  if (process.env.BACKEND_URL) {
    return process.env.BACKEND_URL.replace(/\/+$/, "");
  }
  const protocol = req.protocol || "https";
  const host = req.get("host");
  return `${protocol}://${host}`;
};

const assertPhonePeConfig = () => {
  const missing = [];
  if (!process.env.PHONEPE_CLIENT_ID) missing.push("PHONEPE_CLIENT_ID");
  if (!process.env.PHONEPE_CLIENT_SECRET) missing.push("PHONEPE_CLIENT_SECRET");
  if (missing.length > 0) {
    throw new Error(`Missing PhonePe configuration: ${missing.join(", ")}`);
  }
};

let cachedToken = null;
let cachedTokenExpiresAtMs = 0;

const getPhonePeToken = async () => {
  // Reuse cached OAuth token if it has > 60s remaining before expiry
  if (cachedToken && Date.now() < cachedTokenExpiresAtMs - 60_000) {
    return cachedToken;
  }

  const data = qs.stringify({
    client_id: process.env.PHONEPE_CLIENT_ID,
    client_secret: process.env.PHONEPE_CLIENT_SECRET,
    client_version: process.env.PHONEPE_CLIENT_VERSION || "1",
    grant_type: "client_credentials",
  });

  const response = await axios.post(getPhonePeOAuthUrl(), data, {
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    timeout: 15000,
  });

  if (!response.data?.access_token) {
    throw new Error("Failed to obtain PhonePe OAuth access token.");
  }

  cachedToken = response.data.access_token;
  // PhonePe returns expires_at as Unix epoch seconds (fallback to 10 min)
  const expiresAtSec = Number(response.data.expires_at);
  cachedTokenExpiresAtMs = Number.isFinite(expiresAtSec)
    ? expiresAtSec * 1000
    : Date.now() + 10 * 60 * 1000;

  return cachedToken;
};

// ===================================
// RENDER PAYMENT PAGE (LOGIN + WALLET RECHARGE)
// ===================================
export const renderPaymentPage = (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "text/html; charset=utf-8");

  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>GaonSe Wallet Recharge</title>
  <style>
    :root {
      --bg: #f4f7f5;
      --card: #ffffff;
      --text: #14221b;
      --muted: #5b6e63;
      --primary: #1b7a43;
      --primary-hover: #145e33;
      --phonepe: #5f259f;
      --phonepe-hover: #4a1c7d;
      --border: #dce5df;
      --danger-bg: #fef2f2;
      --danger-text: #b91c1c;
      --success-bg: #ecfdf5;
      --success-text: #047857;
      --warn-bg: #fffbeb;
      --warn-text: #b45309;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      background: linear-gradient(160deg, #edf4ef 0%, #f8faf9 100%);
      color: var(--text);
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .container {
      width: 100%;
      max-width: 440px;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 16px;
      box-shadow: 0 12px 32px rgba(20, 34, 27, 0.08);
      padding: 28px;
    }
    .brand {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 22px;
      padding-bottom: 16px;
      border-bottom: 1px solid var(--border);
    }
    .brand-title {
      font-size: 20px;
      font-weight: 700;
      color: var(--primary);
      letter-spacing: -0.02em;
    }
    .brand-sub {
      font-size: 12px;
      color: var(--muted);
      margin-top: 2px;
    }
    .hidden { display: none !important; }
    h2 {
      font-size: 18px;
      font-weight: 600;
      margin-bottom: 6px;
    }
    p.desc {
      font-size: 13px;
      color: var(--muted);
      margin-bottom: 18px;
      line-height: 1.45;
    }
    .field {
      margin-bottom: 14px;
    }
    label {
      display: block;
      font-size: 13px;
      font-weight: 600;
      margin-bottom: 6px;
      color: var(--text);
    }
    input {
      width: 100%;
      padding: 11px 13px;
      border: 1px solid var(--border);
      border-radius: 10px;
      font-size: 15px;
      outline: none;
      transition: border-color 0.15s, box-shadow 0.15s;
    }
    input:focus {
      border-color: var(--primary);
      box-shadow: 0 0 0 3px rgba(27, 122, 67, 0.12);
    }
    .btn {
      width: 100%;
      padding: 12px 16px;
      border: none;
      border-radius: 10px;
      font-size: 15px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s, opacity 0.15s;
    }
    .btn:disabled {
      opacity: 0.65;
      cursor: not-allowed;
    }
    .btn-primary {
      background: var(--primary);
      color: #fff;
    }
    .btn-primary:hover:not(:disabled) {
      background: var(--primary-hover);
    }
    .btn-phonepe {
      background: var(--phonepe);
      color: #fff;
      margin-top: 8px;
    }
    .btn-phonepe:hover:not(:disabled) {
      background: var(--phonepe-hover);
    }
    .btn-ghost {
      background: transparent;
      color: var(--muted);
      border: 1px solid var(--border);
      width: auto;
      padding: 6px 12px;
      font-size: 12px;
      border-radius: 8px;
    }
    .btn-ghost:hover {
      background: #f3f6f4;
      color: var(--text);
    }
    .alert {
      padding: 11px 13px;
      border-radius: 10px;
      font-size: 13px;
      margin-bottom: 16px;
      line-height: 1.45;
    }
    .alert-error { background: var(--danger-bg); color: var(--danger-text); }
    .alert-success { background: var(--success-bg); color: var(--success-text); }
    .alert-warn { background: var(--warn-bg); color: var(--warn-text); }
    .wallet-card {
      background: linear-gradient(135deg, #166534 0%, #1b7a43 100%);
      color: #fff;
      border-radius: 12px;
      padding: 18px;
      margin-bottom: 18px;
    }
    .wallet-label {
      font-size: 12px;
      opacity: 0.85;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .wallet-balance {
      font-size: 30px;
      font-weight: 700;
      margin-top: 4px;
    }
    .wallet-user {
      font-size: 12px;
      opacity: 0.9;
      margin-top: 8px;
    }
    .chips {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin-bottom: 14px;
    }
    .chip {
      padding: 8px 0;
      border: 1px solid var(--border);
      background: #f9fbfa;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 600;
      color: var(--text);
      cursor: pointer;
    }
    .chip:hover {
      border-color: var(--phonepe);
      color: var(--phonepe);
    }
    .tx-section {
      margin-top: 22px;
      padding-top: 16px;
      border-top: 1px solid var(--border);
    }
    .tx-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--muted);
      margin-bottom: 10px;
    }
    .tx-list {
      list-style: none;
      max-height: 180px;
      overflow-y: auto;
    }
    .tx-item {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 8px 0;
      border-bottom: 1px solid #f0f3f1;
      font-size: 13px;
    }
    .tx-item:last-child { border-bottom: none; }
    .tx-date { font-size: 11px; color: var(--muted); }
    .tx-credit { color: var(--success-text); font-weight: 600; }
    .tx-debit { color: var(--danger-text); font-weight: 600; }
    .loader {
      text-align: center;
      padding: 28px 0;
      font-size: 14px;
      color: var(--muted);
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="brand">
      <div>
        <div class="brand-title">GaonSe Wallet</div>
        <div class="brand-sub">Secure PhonePe Payment Portal</div>
      </div>
      <button id="logoutBtn" class="btn btn-ghost hidden" type="button">Logout</button>
    </div>

    <div id="loadingView" class="loader">Checking session...</div>

    <div id="alertBox" class="alert hidden"></div>

    <!-- LOGIN ONLY VIEW -->
    <section id="loginView" class="hidden">
      <h2>Sign in to continue</h2>
      <p class="desc">Log in with your GaonSe account to access your wallet and recharge via PhonePe.</p>
      <form id="loginForm">
        <div class="field">
          <label for="email">Email</label>
          <input id="email" type="email" autocomplete="email" required placeholder="you@example.com" />
        </div>
        <div class="field">
          <label for="password">Password</label>
          <input id="password" type="password" autocomplete="current-password" required placeholder="Enter your password" />
        </div>
        <button id="loginSubmitBtn" class="btn btn-primary" type="submit">Login</button>
      </form>
    </section>

    <!-- WALLET RECHARGE VIEW -->
    <section id="walletView" class="hidden">
      <div class="wallet-card">
        <div class="wallet-label">Available Wallet Balance</div>
        <div id="walletBalance" class="wallet-balance">&#8377;0.00</div>
        <div id="userSummary" class="wallet-user"></div>
      </div>

      <form id="rechargeForm">
        <div class="field">
          <label for="amount">Recharge Amount (INR)</label>
          <input id="amount" type="number" min="1" max="100000" step="1" required placeholder="Enter amount (e.g. 500)" />
        </div>
        <div class="chips">
          <button type="button" class="chip" data-amount="100">+&#8377;100</button>
          <button type="button" class="chip" data-amount="250">+&#8377;250</button>
          <button type="button" class="chip" data-amount="500">+&#8377;500</button>
          <button type="button" class="chip" data-amount="1000">+&#8377;1000</button>
        </div>
        <button id="payBtn" class="btn btn-phonepe" type="submit">Pay with PhonePe</button>
        <button id="retryVerifyBtn" class="btn btn-ghost hidden" type="button" style="width:100%; margin-top:10px;">
          Check Payment Status Again
        </button>
      </form>

      <div class="tx-section">
        <div class="tx-title">Recent Transactions</div>
        <ul id="txList" class="tx-list"></ul>
      </div>
    </section>
  </div>

  <script>
    const loadingView = document.getElementById("loadingView");
    const loginView = document.getElementById("loginView");
    const walletView = document.getElementById("walletView");
    const logoutBtn = document.getElementById("logoutBtn");
    const alertBox = document.getElementById("alertBox");
    const loginForm = document.getElementById("loginForm");
    const loginSubmitBtn = document.getElementById("loginSubmitBtn");
    const rechargeForm = document.getElementById("rechargeForm");
    const payBtn = document.getElementById("payBtn");
    const retryVerifyBtn = document.getElementById("retryVerifyBtn");
    const amountInput = document.getElementById("amount");
    const walletBalanceEl = document.getElementById("walletBalance");
    const userSummaryEl = document.getElementById("userSummary");
    const txListEl = document.getElementById("txList");

    let pendingTransactionId = new URLSearchParams(window.location.search).get("transactionId");

    function showAlert(message, type) {
      alertBox.textContent = message;
      alertBox.className = "alert alert-" + type;
      alertBox.classList.remove("hidden");
    }

    function clearAlert() {
      alertBox.classList.add("hidden");
      alertBox.textContent = "";
    }

    function showLoginView() {
      loadingView.classList.add("hidden");
      walletView.classList.add("hidden");
      logoutBtn.classList.add("hidden");
      loginView.classList.remove("hidden");
    }

    function showWalletView(user) {
      loadingView.classList.add("hidden");
      loginView.classList.add("hidden");
      walletView.classList.remove("hidden");
      logoutBtn.classList.remove("hidden");
      const label = [user.name, user.email].filter(Boolean).join(" • ");
      userSummaryEl.textContent = label || "Authenticated User";
    }

    function renderWallet(wallet) {
      const balance = Number(wallet?.balance || 0);
      walletBalanceEl.textContent = "\\u20B9" + balance.toFixed(2);
      txListEl.innerHTML = "";

      const txs = Array.isArray(wallet?.transactions)
        ? [...wallet.transactions].reverse().slice(0, 8)
        : [];

      if (txs.length === 0) {
        const li = document.createElement("li");
        li.className = "tx-item";
        li.textContent = "No transactions yet.";
        txListEl.appendChild(li);
        return;
      }

      for (const tx of txs) {
        const li = document.createElement("li");
        li.className = "tx-item";

        const left = document.createElement("div");
        const title = document.createElement("div");
        title.textContent = tx.type === "credit" ? "Wallet Top-up" : "Wallet Debit";
        const date = document.createElement("div");
        date.className = "tx-date";
        date.textContent = tx.date ? new Date(tx.date).toLocaleString() : "";
        left.appendChild(title);
        left.appendChild(date);

        const right = document.createElement("span");
        right.className = tx.type === "credit" ? "tx-credit" : "tx-debit";
        right.textContent = (tx.type === "credit" ? "+" : "-") + "\\u20B9" + Number(tx.amount || 0).toFixed(2);

        li.appendChild(left);
        li.appendChild(right);
        txListEl.appendChild(li);
      }
    }

    async function loadWallet() {
      const res = await fetch("/api/v1/wallet/me", { credentials: "include" });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || "Unable to fetch wallet");
      }
      renderWallet(data.wallet);
    }

    async function verifyTransaction(txId) {
      if (!txId) return;
      retryVerifyBtn.classList.add("hidden");
      showAlert("Verifying PhonePe payment status...", "warn");

      try {
        const res = await fetch("/payment/api/verify-payment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ transactionId: txId }),
        });
        const data = await res.json();

        if (data.status === "completed" && data.success) {
          showAlert("Payment successful! Your wallet has been recharged.", "success");
          await loadWallet();
          window.history.replaceState({}, document.title, "/payment");
          pendingTransactionId = null;
        } else if (data.status === "pending") {
          showAlert(data.message || "Payment is pending confirmation from PhonePe.", "warn");
          retryVerifyBtn.classList.remove("hidden");
        } else {
          showAlert(data.message || "Payment was not completed.", "error");
          window.history.replaceState({}, document.title, "/payment");
          pendingTransactionId = null;
        }
      } catch (err) {
        showAlert(err.message || "Failed to verify payment.", "error");
        retryVerifyBtn.classList.remove("hidden");
      }
    }

    async function init() {
      try {
        const res = await fetch("/api/v1/user/me", { credentials: "include" });
        const data = await res.json();
        if (!res.ok || !data.success || !data.user) {
          showLoginView();
          return;
        }

        showWalletView(data.user);
        await loadWallet();

        if (pendingTransactionId) {
          await verifyTransaction(pendingTransactionId);
        }
      } catch (_) {
        showLoginView();
      }
    }

    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearAlert();
      loginSubmitBtn.disabled = true;
      loginSubmitBtn.textContent = "Signing in...";

      try {
        const email = document.getElementById("email").value.trim();
        const password = document.getElementById("password").value;

        const res = await fetch("/api/v1/user/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ email, password }),
        });
        const data = await res.json();

        if (!res.ok || !data.success) {
          throw new Error(data.message || "Invalid email or password");
        }

        showWalletView(data.user);
        await loadWallet();
        if (pendingTransactionId) {
          await verifyTransaction(pendingTransactionId);
        }
      } catch (err) {
        showAlert(err.message || "Login failed", "error");
      } finally {
        loginSubmitBtn.disabled = false;
        loginSubmitBtn.textContent = "Login";
      }
    });

    logoutBtn.addEventListener("click", async () => {
      clearAlert();
      await fetch("/api/v1/user/logout", { credentials: "include" });
      showLoginView();
    });

    document.querySelectorAll(".chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        amountInput.value = chip.getAttribute("data-amount");
      });
    });

    retryVerifyBtn.addEventListener("click", () => {
      if (pendingTransactionId) {
        verifyTransaction(pendingTransactionId);
      }
    });

    rechargeForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      clearAlert();
      const amount = Number(amountInput.value);

      if (!Number.isFinite(amount) || amount < 1 || amount > 100000) {
        showAlert("Please enter a valid amount between ₹1 and ₹100,000.", "error");
        return;
      }

      payBtn.disabled = true;
      payBtn.textContent = "Connecting to PhonePe...";

      try {
        const res = await fetch("/payment/api/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ amount }),
        });
        const data = await res.json();

        if (!res.ok || !data.success || !data.redirectUrl) {
          throw new Error(data.message || "Unable to initiate PhonePe payment");
        }

        window.location.href = data.redirectUrl;
      } catch (err) {
        showAlert(err.message || "Payment initiation failed", "error");
        payBtn.disabled = false;
        payBtn.textContent = "Pay with PhonePe";
      }
    });

    init();
  </script>
</body>
</html>`);
};

// ===================================
// CREATE WEB WALLET ORDER (PhonePe V2)
// ===================================
export const createWebWalletOrder = async (req, res) => {
  try {
    assertPhonePeConfig();

    const amount = Number(req.body.amount);
    if (!Number.isFinite(amount) || amount < 1 || amount > 100000) {
      return res.status(400).json({
        success: false,
        message: "Amount must be between 1 and 100000 INR.",
      });
    }

    const amountInPaise = Math.round(amount * 100);
    const normalizedAmount = amountInPaise / 100;
    const merchantOrderId = `TXN_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const baseUrl = getBaseUrl(req);
    const redirectUrl = `${baseUrl}/payment?transactionId=${encodeURIComponent(merchantOrderId)}`;

    const accessToken = await getPhonePeToken();

    const payload = {
      merchantOrderId,
      amount: amountInPaise,
      expireAfter: 1200,
      paymentFlow: {
        type: "PG_CHECKOUT",
        message: "Wallet Topup",
        merchantUrls: {
          redirectUrl,
        },
      },
    };

    const response = await axios.post(getPhonePeCheckoutUrl(), payload, {
      headers: {
        Authorization: `O-Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      timeout: 15000,
    });

    const phonePeRedirectUrl =
      response.data?.redirectUrl ||
      response.data?.instrumentResponse?.redirectInfo?.url;

    if (!phonePeRedirectUrl) {
      return res.status(502).json({
        success: false,
        message: "PhonePe did not return a checkout redirect URL.",
      });
    }

    await Payment.create({
      user: req.user._id,
      amount: normalizedAmount,
      transactionId: merchantOrderId,
      status: "created",
    });

    return res.status(200).json({
      success: true,
      redirectUrl: phonePeRedirectUrl,
      transactionId: merchantOrderId,
    });
  } catch (error) {
    console.error("WEB WALLET CREATE ORDER ERROR:", error?.response?.data || error.message);
    return res.status(error?.response?.status || 500).json({
      success: false,
      message:
        error?.response?.data?.message ||
        error.message ||
        "Failed to create PhonePe order.",
    });
  }
};

// ===================================
// VERIFY WEB WALLET PAYMENT (PhonePe V2)
// ===================================
export const verifyWebWalletPayment = async (req, res) => {
  try {
    assertPhonePeConfig();

    const { transactionId } = req.body;
    if (!transactionId || typeof transactionId !== "string") {
      return res.status(400).json({
        success: false,
        message: "Valid transactionId is required.",
      });
    }

    const payment = await Payment.findOne({
      transactionId,
      user: req.user._id,
    });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment record not found.",
      });
    }

    if (payment.status === "completed") {
      const wallet = await Wallet.findOne({ user: req.user._id });
      return res.json({
        success: true,
        status: "completed",
        message: "Payment already verified.",
        payment,
        wallet,
      });
    }

    if (payment.status === "failed") {
      return res.json({
        success: false,
        status: "failed",
        message: "Payment failed.",
        payment,
      });
    }

    const accessToken = await getPhonePeToken();
    const response = await axios.get(getPhonePeStatusUrl(transactionId), {
      headers: {
        Authorization: `O-Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      timeout: 15000,
    });

    const gatewayStatus = response.data?.state || response.data?.status;
    const paidAmountPaise = Number(response.data?.amount);
    const expectedAmountPaise = Math.round(payment.amount * 100);

    if (gatewayStatus === "COMPLETED" || gatewayStatus === "PAYMENT_SUCCESS") {
      if (Number.isFinite(paidAmountPaise) && paidAmountPaise !== expectedAmountPaise) {
        return res.status(400).json({
          success: false,
          status: "failed",
          message: "Payment amount mismatch detected.",
        });
      }
      // Atomic transition prevents double-crediting if webhook and redirect race
      const updatedPayment = await Payment.findOneAndUpdate(
        { _id: payment._id, status: { $ne: "completed" } },
        { $set: { status: "completed" } },
        { new: true }
      );

      let wallet;
      if (updatedPayment) {
        wallet = await Wallet.findOneAndUpdate(
          { user: payment.user },
          {
            $inc: { balance: payment.amount },
            $push: {
              transactions: {
                amount: payment.amount,
                type: "credit",
                date: new Date(),
              },
            },
          },
          { upsert: true, new: true }
        );
      } else {
        wallet = await Wallet.findOne({ user: payment.user });
      }

      return res.json({
        success: true,
        status: "completed",
        message: "Payment verified successfully.",
        payment: updatedPayment || payment,
        wallet,
      });
    }

    if (gatewayStatus === "FAILED" || gatewayStatus === "PAYMENT_ERROR") {
      const failedPayment = await Payment.findOneAndUpdate(
        { _id: payment._id, status: "created" },
        { $set: { status: "failed" } },
        { new: true }
      );

      return res.json({
        success: false,
        status: "failed",
        message: "Payment failed at PhonePe.",
        payment: failedPayment || payment,
      });
    }

    return res.json({
      success: true,
      status: "pending",
      message: "Payment is still pending.",
      payment,
    });
  } catch (error) {
    console.error("WEB WALLET VERIFY ERROR:", error?.response?.data || error.message);
    return res.status(error?.response?.status || 500).json({
      success: false,
      message:
        error?.response?.data?.message ||
        error.message ||
        "Failed to verify PhonePe payment.",
    });
  }
};
