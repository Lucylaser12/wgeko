"use client";

import { useEffect, useState, useCallback } from "react";

// ---------------------------------------------------------------------------
// Binance public API -- browser se seedha call hoti hai (CORS allowed)
// Koi API key nahi chahiye
// ---------------------------------------------------------------------------
const BINANCE_BASE = "https://api.binance.com/api/v3";

async function fetchBinancePrice() {
  // 24hr ticker -- live price + 24h change deta hai
  const res = await fetch(`${BINANCE_BASE}/ticker/24hr?symbol=BTCUSDT`);
  if (!res.ok) throw new Error(`Binance price error: ${res.status}`);
  const d = await res.json();
  return {
    price: parseFloat(d.lastPrice),
    change24h: parseFloat(d.priceChangePercent),
    high24h: parseFloat(d.highPrice),
    low24h: parseFloat(d.lowPrice),
    volume24h: parseFloat(d.volume),
  };
}

async function fetchBinanceCandles(interval = "1h", limit = 120) {
  // Klines (OHLCV candles) -- technical indicators ke liye
  const res = await fetch(
    `${BINANCE_BASE}/klines?symbol=BTCUSDT&interval=${interval}&limit=${limit}`
  );
  if (!res.ok) throw new Error(`Binance klines error: ${res.status}`);
  const raw = await res.json();
  return raw.map((c) => ({
    time: c[0],
    open: parseFloat(c[1]),
    high: parseFloat(c[2]),
    low: parseFloat(c[3]),
    close: parseFloat(c[4]),
    volume: parseFloat(c[5]),
  }));
}

// ---------------------------------------------------------------------------
// Technical indicators -- JavaScript me
// ---------------------------------------------------------------------------
function calcRSI(closes, period = 14) {
  if (closes.length < period + 1) return 50;
  let gains = 0, losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff;
    else losses -= diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function calcEMA(closes, period) {
  const k = 2 / (period + 1);
  let ema = closes[0];
  for (let i = 1; i < closes.length; i++) {
    ema = closes[i] * k + ema * (1 - k);
  }
  return ema;
}

function calcMACD(closes) {
  const ema12 = calcEMA(closes, 12);
  const ema26 = calcEMA(closes, 26);
  return ema12 - ema26;
}

function calcSMA(closes, period) {
  const slice = closes.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / slice.length;
}

function calcBollingerPct(closes, period = 20) {
  const sma = calcSMA(closes, period);
  const slice = closes.slice(-period);
  const std = Math.sqrt(slice.reduce((a, b) => a + Math.pow(b - sma, 2), 0) / period);
  const upper = sma + 2 * std;
  const lower = sma - 2 * std;
  const last = closes[closes.length - 1];
  if (upper === lower) return 0.5;
  return (last - lower) / (upper - lower);
}

// ---------------------------------------------------------------------------
// Direction prediction -- weighted technical signal combination
// (Walk-forward ML model ki jagah -- client-side Python nahi chal sakta)
// Ye production ML model nahi hai; sirf indicator-based heuristic hai
// ---------------------------------------------------------------------------
function predictDirection(candles) {
  if (candles.length < 30) return { prediction: "unknown", probUp: 0.5, signals: {} };

  const closes = candles.map((c) => c.close);
  const last = closes[closes.length - 1];

  const rsi = calcRSI(closes, 14);
  const macd = calcMACD(closes);
  const sma20 = calcSMA(closes, 20);
  const sma50 = calcSMA(closes, Math.min(50, closes.length - 1));
  const bbPct = calcBollingerPct(closes, 20);

  // Momentum -- last 6 candles ka return
  const momentum = (last - closes[closes.length - 7]) / closes[closes.length - 7];

  // Har signal ka score: +1 bullish, -1 bearish, 0 neutral
  const signals = {
    rsi: rsi < 30 ? 1 : rsi > 70 ? -1 : rsi < 50 ? -0.3 : 0.3,
    macd: macd > 0 ? 0.6 : -0.6,
    trend: last > sma20 ? 0.5 : -0.5,
    longTrend: last > sma50 ? 0.4 : -0.4,
    bollinger: bbPct < 0.2 ? 0.7 : bbPct > 0.8 ? -0.7 : 0,
    momentum: momentum > 0.005 ? 0.5 : momentum < -0.005 ? -0.5 : 0,
  };

  // Weighted average
  const weights = { rsi: 0.2, macd: 0.2, trend: 0.2, longTrend: 0.15, bollinger: 0.15, momentum: 0.1 };
  let score = 0;
  for (const key in signals) score += signals[key] * weights[key];

  // Score [-1, 1] ko probability [0.35, 0.65] me map karo
  // (realistic range -- indicators kabhi bhi 50% se bahut dur nahi hote)
  const probUp = Math.max(0.35, Math.min(0.65, 0.5 + score * 0.3));

  return {
    prediction: probUp >= 0.5 ? "up" : "down",
    probUp,
    confidencePct: Math.abs(probUp - 0.5) * 200,
    signals,
    rsi: rsi.toFixed(1),
    macd: macd.toFixed(1),
    bbPct: (bbPct * 100).toFixed(1),
  };
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------
export default function HomePage() {
  const [ticker, setTicker] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [candles, setCandles] = useState([]);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [interval, setInterval_] = useState("1h");

  const refresh = useCallback(async (selectedInterval) => {
    try {
      setError(null);
      const [tickerData, candleData] = await Promise.all([
        fetchBinancePrice(),
        fetchBinanceCandles(selectedInterval, 120),
      ]);
      setTicker(tickerData);
      setCandles(candleData);
      setAnalysis(predictDirection(candleData));
      setLastUpdated(new Date());
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh(interval);
    const timer = setInterval(() => refresh(interval), 30000); // har 30s refresh
    return () => clearInterval(timer);
  }, [interval, refresh]);

  const handleInterval = (iv) => {
    setInterval_(iv);
    setLoading(true);
    refresh(iv);
  };

  if (loading) {
    return (
      <div style={styles.page}>
        <div style={styles.container}>
          <h1 style={styles.title}>BTC direction predictor</h1>
          <p style={{ color: "#888", marginTop: 40 }}>Binance se data aa raha hai...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div style={styles.page}>
        <div style={styles.container}>
          <h1 style={styles.title}>BTC direction predictor</h1>
          <div style={{ ...styles.disclaimer, marginTop: 24 }}>
            ⚠️ Error: {error}
            <br />
            <small>Binance aapke region me accessible nahi ho sakta. Browser console check karo.</small>
          </div>
          <button style={{ marginTop: 16 }} onClick={() => refresh(interval)}>Retry</button>
        </div>
      </div>
    );
  }

  const isUp = analysis?.prediction === "up";
  const predColor = isUp ? "#3B5BA5" : "#A8453B";

  return (
    <div style={styles.page}>
      <div style={styles.container}>

        {/* Header */}
        <h1 style={styles.title}>BTC direction predictor</h1>
        <p style={styles.subtitle}>
          Live Binance data &mdash; educational demo, not financial advice
        </p>

        {/* Live price */}
        <div style={styles.priceRow}>
          <span style={styles.priceVal}>
            ${ticker?.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
          <span style={{
            ...styles.priceChange,
            color: ticker?.change24h >= 0 ? "#3B5BA5" : "#A8453B",
          }}>
            {ticker?.change24h >= 0 ? "+" : ""}{ticker?.change24h.toFixed(2)}% (24h)
          </span>
        </div>

        {/* 24h stats */}
        <div style={styles.miniStats}>
          <span>H: ${ticker?.high24h.toLocaleString(undefined, {maximumFractionDigits: 0})}</span>
          <span>L: ${ticker?.low24h.toLocaleString(undefined, {maximumFractionDigits: 0})}</span>
          <span>Vol: {(ticker?.volume24h / 1000).toFixed(0)}K BTC</span>
        </div>

        {/* Interval selector */}
        <div style={styles.intervalRow}>
          {["15m", "1h", "4h"].map((iv) => (
            <button
              key={iv}
              onClick={() => handleInterval(iv)}
              style={{
                ...styles.intervalBtn,
                background: interval === iv ? "#1C1B19" : "#EFEDE5",
                color: interval === iv ? "#F7F5F0" : "#1C1B19",
              }}
            >
              {iv}
            </button>
          ))}
          <span style={styles.refreshNote}>
            auto-refresh 30s {lastUpdated ? `· ${lastUpdated.toLocaleTimeString()}` : ""}
          </span>
        </div>

        {/* Prediction card */}
        <div style={styles.card}>
          <p style={styles.cardLabel}>Next {interval} candle, model says</p>
          <div style={{ ...styles.predictionBig, color: predColor }}>
            {analysis?.prediction?.toUpperCase()}
          </div>
          <p style={styles.confidenceText}>
            Probability up: {(analysis?.probUp * 100).toFixed(1)}%
            &nbsp;&middot;&nbsp;
            {analysis?.confidencePct.toFixed(1)}% above coin-flip
          </p>
        </div>

        {/* Indicators */}
        <div style={styles.indicatorGrid}>
          <div style={styles.indicatorBox}>
            <p style={styles.statLabel}>RSI (14)</p>
            <p style={{
              ...styles.statValue,
              color: analysis?.rsi < 30 ? "#3B5BA5" : analysis?.rsi > 70 ? "#A8453B" : "#1C1B19"
            }}>
              {analysis?.rsi}
            </p>
            <p style={styles.statHint}>
              {analysis?.rsi < 30 ? "oversold" : analysis?.rsi > 70 ? "overbought" : "neutral"}
            </p>
          </div>
          <div style={styles.indicatorBox}>
            <p style={styles.statLabel}>MACD</p>
            <p style={{
              ...styles.statValue,
              color: analysis?.macd > 0 ? "#3B5BA5" : "#A8453B"
            }}>
              {analysis?.macd}
            </p>
            <p style={styles.statHint}>{analysis?.macd > 0 ? "bullish" : "bearish"}</p>
          </div>
          <div style={styles.indicatorBox}>
            <p style={styles.statLabel}>Bollinger %B</p>
            <p style={{
              ...styles.statValue,
              color: analysis?.bbPct < 20 ? "#3B5BA5" : analysis?.bbPct > 80 ? "#A8453B" : "#1C1B19"
            }}>
              {analysis?.bbPct}%
            </p>
            <p style={styles.statHint}>
              {analysis?.bbPct < 20 ? "near low band" : analysis?.bbPct > 80 ? "near high band" : "mid range"}
            </p>
          </div>
        </div>

        {/* Disclaimer */}
        <div style={styles.disclaimer}>
          ⚠️ Ye sirf educational project hai. Indicators-based heuristic hai,
          trained ML model nahi. Out-of-sample accuracy coin-flip (~50%) ke
          kareeb hoti hai. Real money trading ke liye use na karein.
        </div>

      </div>
    </div>
  );
}

const styles = {
  page: {
    minHeight: "100vh",
    background: "#F7F5F0",
    display: "flex",
    justifyContent: "center",
    padding: "40px 16px",
    fontFamily: "system-ui, sans-serif",
    color: "#1C1B19",
  },
  container: { width: "100%", maxWidth: 480 },
  title: { fontSize: 24, fontWeight: 600, marginBottom: 4 },
  subtitle: { fontSize: 13, color: "#777", marginBottom: 20 },
  priceRow: { display: "flex", alignItems: "baseline", gap: 10, marginBottom: 4 },
  priceVal: { fontSize: 32, fontWeight: 700, fontFamily: "monospace" },
  priceChange: { fontSize: 14, fontFamily: "monospace" },
  miniStats: {
    display: "flex", gap: 14, fontSize: 12,
    color: "#888", fontFamily: "monospace", marginBottom: 20,
  },
  intervalRow: {
    display: "flex", alignItems: "center", gap: 6, marginBottom: 16,
  },
  intervalBtn: {
    border: "none", borderRadius: 8, padding: "5px 12px",
    fontSize: 13, fontWeight: 500, cursor: "pointer",
  },
  refreshNote: { fontSize: 11, color: "#AAA", marginLeft: 6 },
  card: {
    background: "#FFFFFF", border: "1px solid #E5E2D9",
    borderRadius: 16, padding: "24px",
    textAlign: "center", marginBottom: 14,
  },
  cardLabel: { fontSize: 13, color: "#777", marginBottom: 10 },
  predictionBig: { fontSize: 48, fontWeight: 700, letterSpacing: 1, marginBottom: 8 },
  confidenceText: { fontSize: 13, color: "#555" },
  indicatorGrid: {
    display: "grid", gridTemplateColumns: "repeat(3, 1fr)",
    gap: 10, marginBottom: 16,
  },
  indicatorBox: {
    background: "#EFEDE5", borderRadius: 10,
    padding: "12px 10px", textAlign: "center",
  },
  statLabel: { fontSize: 11, color: "#777", marginBottom: 2 },
  statValue: { fontSize: 15, fontWeight: 600, marginBottom: 2 },
  statHint: { fontSize: 10, color: "#999" },
  disclaimer: {
    fontSize: 12, color: "#8A5A1E", background: "#FBF0DC",
    borderRadius: 10, padding: "12px 14px", lineHeight: 1.6,
  },
};
