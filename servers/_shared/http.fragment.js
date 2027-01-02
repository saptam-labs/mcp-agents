// ---------- HTTP policy ----------
// Sized for a phone on a slow network: 15 seconds to connect, 30 seconds to
// read, 45 seconds for the whole call, and one retry when a timeout or a reset
// cuts the call short. Every failure names the stage that failed.

const HTTP_POLICY = { connectMs: 15000, readMs: 30000, totalMs: 45000, retryDelayMs: 400 };

function httpCode(err) {
  const seen = new Set();
  const codes = [];
  const collect = (value, depth) => {
    if (!value || depth > 3 || seen.has(value)) return;
    seen.add(value);
    if (typeof value.code === 'string') codes.push(value.code);
    if (Array.isArray(value.errors)) value.errors.forEach((one) => collect(one, depth + 1));
    if (value.cause) collect(value.cause, depth + 1);
  };
  collect(err, 0);
  collect((err && err.cause) || null, 0);
  const priority = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'EHOSTUNREACH', 'ENETUNREACH'];
  const found = priority.find((code) => codes.includes(code));
  return found || codes[0] || '';
}

function httpStageOf(err) {
  const code = httpCode(err);
  const name = String((err && err.name) || '');
  if (code === 'UND_ERR_CONNECT_TIMEOUT') return 'connect';
  if (name === 'AbortError' || name === 'TimeoutError') return 'waiting for the reply';
  if (code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT') return 'waiting for the reply';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'name resolution';
  if (code === 'ECONNREFUSED' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return 'connect';
  if (code === 'ECONNRESET' || code === 'EPIPE' || code === 'UND_ERR_SOCKET') return 'connection reset';
  if (/CERT|TLS|SSL/i.test(code)) return 'TLS';
  return '';
}

function httpRetryable(err) {
  const stage = httpStageOf(err);
  return stage === 'waiting for the reply' || stage === 'connection reset' || stage === 'connect';
}

function httpFailText(stage, target, err) {
  const code = httpCode(err);
  const detail = String((err && err.message) || err || '').trim();
  const total = Math.round(HTTP_POLICY.totalMs / 1000);
  if (stage === 'name resolution') return 'Could not resolve the host in ' + target + '. Check the address and the connection.';
  if (stage === 'connect' && code === 'ECONNREFUSED') return 'The connection to ' + target + ' was refused: nothing is listening on that address and port.';
  if (stage === 'connect') return 'Could not open a connection to ' + target + ' within ' + Math.round(HTTP_POLICY.connectMs / 1000) + ' seconds. The host is not reachable from here.';
  if (stage === 'TLS') return 'The secure connection to ' + target + ' failed' + (code ? ' (' + code + ')' : '') + '. A proxy or an outdated certificate on the network is the usual cause.';
  if (stage === 'connection reset') return 'The connection to ' + target + ' was reset before the reply arrived, twice.';
  if (stage === 'waiting for the reply') return target + ' accepted the connection and then did not reply within ' + total + ' seconds, twice.';
  return 'The request to ' + target + ' failed' + (detail ? ': ' + detail : '') + '.';
}

async function httpFetch(url, options, policy) {
  const settings = Object.assign({}, options || {});
  const limits = Object.assign({}, HTTP_POLICY, policy || {});
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limits.totalMs);
    try {
      return await host().fetch(url, Object.assign({}, settings, { signal: controller.signal }));
    } catch (err) {
      lastError = err;
      if (attempt === 0 && httpRetryable(err)) {
        clearTimeout(timer);
        await new Promise((resolve) => setTimeout(resolve, limits.retryDelayMs));
        continue;
      }
      const error = new Error(httpFailText(httpStageOf(err), url, err));
      error.stage = httpStageOf(err) || 'request';
      error.cause = err;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(httpFailText(httpStageOf(lastError), url, lastError));
}
