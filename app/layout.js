export const metadata = {
  title: "BTC Direction Predictor",
  description: "Live BTC direction prediction using Binance data",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
