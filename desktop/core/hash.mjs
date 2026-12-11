// SHA-256 ueber WebCrypto. WebCrypto gibt es im Node wie in der WebView des
// Mac-Hosts, deshalb laesst sich derselbe Code in beiden Umgebungen nutzen.
export async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
}
