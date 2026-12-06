// Safe recursive-descent mathematical expression parser & evaluator.
// Does NOT use eval(), new Function(), or any dynamic code execution.

export type CalcToken =
  | { type: 'number'; value: number }
  | { type: 'op'; value: '+' | '-' | '*' | '/' }
  | { type: 'percent' }
  | { type: 'lparen' }
  | { type: 'rparen' };

export type CalculatorEvalResult =
  | { ok: true; value: number; formatted: string }
  | { ok: false; error: string };

const MAX_MAGNITUDE = 1e15;

export function normalizeCalcInput(raw: string): string {
  return raw
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/\s+/g, '');
}

export function formatCalculatorNumber(value: number): string {
  if (!Number.isFinite(value)) return 'Error';
  // Clean floating point representation noise (e.g. 0.1 + 0.2 = 0.30000000000000004)
  const cleaned = Object.is(value, -0) ? 0 : Number(value.toPrecision(12));
  if (Math.abs(cleaned) >= 1e12 || (Math.abs(cleaned) > 0 && Math.abs(cleaned) < 1e-7)) {
    return cleaned.toExponential(6).replace(/\.?0+e/, 'e');
  }
  return cleaned.toLocaleString('en-US', {
    maximumFractionDigits: 8,
  });
}

export function formatCalculatorRawValue(value: number): string {
  if (!Number.isFinite(value)) return '';
  const cleaned = Object.is(value, -0) ? 0 : Number(value.toPrecision(12));
  return String(cleaned);
}

function tokenizeExpression(expr: string): { ok: true; tokens: CalcToken[] } | { ok: false; error: string } {
  const clean = normalizeCalcInput(expr);
  if (!clean) {
    return { ok: false, error: 'Enter an expression' };
  }

  const tokens: CalcToken[] = [];
  let i = 0;
  let openParens = 0;

  while (i < clean.length) {
    const ch = clean[i];

    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let numStr = '';
      let dotCount = 0;
      while (i < clean.length && ((clean[i] >= '0' && clean[i] <= '9') || clean[i] === '.')) {
        if (clean[i] === '.') {
          dotCount += 1;
          if (dotCount > 1) {
            return { ok: false, error: 'Invalid decimal number' };
          }
        }
        numStr += clean[i];
        i += 1;
      }
      if (numStr === '.') {
        return { ok: false, error: 'Invalid decimal point' };
      }
      const parsed = Number(numStr);
      if (!Number.isFinite(parsed)) {
        return { ok: false, error: 'Number out of range' };
      }
      // Implicit multiplication e.g. "(2+3)4" or "10%2"
      const prev = tokens[tokens.length - 1];
      if (prev && (prev.type === 'rparen' || prev.type === 'percent')) {
        tokens.push({ type: 'op', value: '*' });
      }
      tokens.push({ type: 'number', value: parsed });
      continue;
    }

    if (ch === '(') {
      const prev = tokens[tokens.length - 1];
      if (prev && (prev.type === 'number' || prev.type === 'rparen' || prev.type === 'percent')) {
        tokens.push({ type: 'op', value: '*' });
      }
      openParens += 1;
      tokens.push({ type: 'lparen' });
      i += 1;
      continue;
    }

    if (ch === ')') {
      if (openParens <= 0) {
        return { ok: false, error: 'Unmatched closing bracket' };
      }
      const prev = tokens[tokens.length - 1];
      if (!prev || prev.type === 'lparen' || prev.type === 'op') {
        return { ok: false, error: 'Incomplete bracket expression' };
      }
      openParens -= 1;
      tokens.push({ type: 'rparen' });
      i += 1;
      continue;
    }

    if (ch === '%') {
      const prev = tokens[tokens.length - 1];
      if (!prev || prev.type === 'op' || prev.type === 'lparen') {
        return { ok: false, error: 'Invalid % placement' };
      }
      tokens.push({ type: 'percent' });
      i += 1;
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      const prev = tokens[tokens.length - 1];
      if (prev && prev.type === 'op') {
        return { ok: false, error: 'Invalid consecutive operators' };
      }
      if (!prev || prev.type === 'lparen') {
        if (ch === '*' || ch === '/') {
          return { ok: false, error: 'Invalid leading operator' };
        }
      }
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }

    return { ok: false, error: 'Unsupported character in expression' };
  }

  if (openParens !== 0) {
    return { ok: false, error: 'Unclosed bracket "("' };
  }

  const last = tokens[tokens.length - 1];
  if (!last || last.type === 'op' || last.type === 'lparen') {
    return { ok: false, error: 'Incomplete expression' };
  }

  return { ok: true, tokens };
}

export function evaluateCalculatorExpression(expr: string): CalculatorEvalResult {
  const tokRes = tokenizeExpression(expr);
  if (!tokRes.ok) {
    return { ok: false, error: tokRes.error };
  }

  const tokens = tokRes.tokens;
  let pos = 0;

  const peek = (): CalcToken | undefined => tokens[pos];
  const consume = (): CalcToken => {
    const t = tokens[pos];
    pos += 1;
    return t;
  };

  const parseExpression = (): number => {
    let left = parseTerm();
    while (true) {
      const next = peek();
      if (next?.type === 'op' && (next.value === '+' || next.value === '-')) {
        consume();
        const right = parseTerm();
        left = next.value === '+' ? left + right : left - right;
        if (!Number.isFinite(left) || Math.abs(left) > MAX_MAGNITUDE) {
          throw new Error('Number too large');
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseUnary();
    while (true) {
      const next = peek();
      if (next?.type === 'op' && (next.value === '*' || next.value === '/')) {
        consume();
        const right = parseUnary();
        if (next.value === '/') {
          if (right === 0) {
            throw new Error('Cannot divide by zero');
          }
          left = left / right;
        } else {
          left = left * right;
        }
        if (!Number.isFinite(left) || Math.abs(left) > MAX_MAGNITUDE) {
          throw new Error('Number too large');
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parseUnary = (): number => {
    const next = peek();
    if (next?.type === 'op' && (next.value === '+' || next.value === '-')) {
      consume();
      const val = parseUnary();
      return next.value === '-' ? -val : val;
    }
    return parsePostfix();
  };

  const parsePostfix = (): number => {
    let val = parsePrimary();
    while (peek()?.type === 'percent') {
      consume();
      val = val / 100;
    }
    return val;
  };

  const parsePrimary = (): number => {
    const tok = consume();
    if (!tok) {
      throw new Error('Incomplete expression');
    }
    if (tok.type === 'number') {
      return tok.value;
    }
    if (tok.type === 'lparen') {
      const inner = parseExpression();
      const closing = consume();
      if (!closing || closing.type !== 'rparen') {
        throw new Error('Unclosed bracket "("');
      }
      return inner;
    }
    throw new Error('Invalid expression syntax');
  };

  try {
    const rawValue = parseExpression();
    if (pos < tokens.length) {
      return { ok: false, error: 'Invalid expression syntax' };
    }
    if (!Number.isFinite(rawValue) || Math.abs(rawValue) > MAX_MAGNITUDE) {
      return { ok: false, error: 'Result out of range' };
    }
    const cleanValue = Object.is(rawValue, -0)
      ? 0
      : Number(rawValue.toPrecision(12));
    return {
      ok: true,
      value: cleanValue,
      formatted: formatCalculatorNumber(cleanValue),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid expression',
    };
  }
}
