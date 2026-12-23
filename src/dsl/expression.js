/**
 * ============================================================================
 * EXPRESSION EVALUATOR
 * ============================================================================
 *
 * Safely evaluates mathematical expressions with variable substitution
 * Supports: +, -, *, /, (), numbers, and variable references
 */
// Functions and constants a formula can use (a wave shape: wave shape
// sin(x) + 0.3 * sin(3 * x)). Still no eval: each is a plain function here.
const FUNCTIONS = {
  sin: { args: 1, fn: Math.sin },
  cos: { args: 1, fn: Math.cos },
  abs: { args: 1, fn: Math.abs },
  pow: { args: 2, fn: Math.pow },
};
const CONSTANTS = { pi: Math.PI };

/** Whether token i is a function name followed by "(" */
function isCall(tokens, i) {
  const t = tokens[i];
  return t.type === 'variable' && Object.hasOwn(FUNCTIONS, t.value)
    && tokens[i + 1]?.type === 'operator' && tokens[i + 1].value === '(';
}

/** Turn function names into calls and constants into numbers */
function markBuiltIns(tokens) {
  return tokens.map((t, i) => {
    if (isCall(tokens, i)) return { type: 'function', value: t.value };
    if (t.type === 'variable' && Object.hasOwn(CONSTANTS, t.value)) return { type: 'number', value: CONSTANTS[t.value] };
    return t;
  });
}

class ExpressionEvaluator {
  /**
   * Evaluate a mathematical expression with variable substitution
   * @param {string} expression - The expression to evaluate (e.g., "x + 5 * 2")
   * @param {function} variableResolver - Function to resolve variable values
   * @returns {number} The result of the evaluation
   */
  static evaluate(expression, variableResolver) {
    try {
      // Tokenize the expression
      const tokens = markBuiltIns(this._tokenize(expression));

      // Replace variable tokens with their values
      const resolvedTokens = tokens.map(token => {
        if (token.type === 'variable') {
          const value = variableResolver(token.value);
          if (value === null || value === undefined) {
            throw new Error(`Variable "${token.value}" not found`);
          }
          return { type: 'number', value: parseFloat(value) };
        }
        return token;
      });

      // Evaluate the expression using precedence climbing
      const result = this._evaluateTokens(resolvedTokens);
      if (!Number.isFinite(result)) {
        throw new Error(`Expression did not produce a finite number: ${expression}`);
      }
      return result;
    } catch (error) {
      // A bad or unfinished expression is the writer's, reported by the parser
      return null;
    }
  }

  /**
   * Tokenize an expression into numbers, operators, and variables
   */
  static _tokenize(expression) {
    const tokens = [];
    const str = expression;
    let i = 0;

    while (i < str.length) {
      const char = str[i];

      // Whitespace is a token boundary, not removable — "5 5" must not
      // silently merge into "55"
      if (char === ' ' || char === '\t') {
        i++;
        continue;
      }

      // Numbers (including decimals)
      if (char >= '0' && char <= '9' || char === '.') {
        let num = '';
        while (i < str.length && (str[i] >= '0' && str[i] <= '9' || str[i] === '.')) {
          num += str[i];
          i++;
        }
        if (num === '.' || num.indexOf('.') !== num.lastIndexOf('.')) {
          throw new Error(`"${num}" is not a number`);
        }
        tokens.push({ type: 'number', value: parseFloat(num) });
        continue;
      }

      // Operators
      if (char === '+' || char === '-' || char === '*' || char === '/' || char === '(' || char === ')' || char === ',') {
        tokens.push({ type: 'operator', value: char });
        i++;
        continue;
      }

      // Variables (letters and underscores)
      if ((char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z') || char === '_') {
        let varName = '';
        while (i < str.length && ((str[i] >= 'a' && str[i] <= 'z') || (str[i] >= 'A' && str[i] <= 'Z') || str[i] === '_' || (str[i] >= '0' && str[i] <= '9'))) {
          varName += str[i];
          i++;
        }
        tokens.push({ type: 'variable', value: varName });
        continue;
      }

      // Unknown character - error out rather than silently mutating the
      // expression (e.g. "x % 2" must not become "x2")
      throw new Error(`Unknown character "${char}" in expression`);
    }

    return tokens;
  }

  /**
   * Evaluate tokenized expression with operator precedence
   */
  static _evaluateTokens(tokens) {
    let index = 0;

    const parseExpression = () => {
      return parseAddSub();
    };

    const parseAddSub = () => {
      let left = parseMulDiv();

      while (index < tokens.length && tokens[index].type === 'operator' && (tokens[index].value === '+' || tokens[index].value === '-')) {
        const op = tokens[index].value;
        index++;
        const right = parseMulDiv();
        left = op === '+' ? left + right : left - right;
      }

      return left;
    };

    const parseMulDiv = () => {
      let left = parsePrimary();

      while (index < tokens.length && tokens[index].type === 'operator' && (tokens[index].value === '*' || tokens[index].value === '/')) {
        const op = tokens[index].value;
        index++;
        const right = parsePrimary();
        if (op === '/' && right === 0) {
          throw new Error('Division by zero');
        }
        left = op === '*' ? left * right : left / right;
      }

      return left;
    };

    const parsePrimary = () => {
      const token = tokens[index];
      if (!token) {
        throw new Error('Unexpected end of expression');
      }

      if (token.type === 'number') {
        index++;
        return token.value;
      }

      if (token.type === 'function') {
        const { args, fn } = FUNCTIONS[token.value];
        index += 2; // the name and its '('
        const values = [parseExpression()];
        while (tokens[index]?.type === 'operator' && tokens[index].value === ',') {
          index++;
          values.push(parseExpression());
        }
        if (!tokens[index] || tokens[index].value !== ')') {
          throw new Error('Missing closing parenthesis');
        }
        index++;
        if (values.length !== args) {
          throw new Error(`${token.value} takes ${args === 1 ? 'one number' : `${args} numbers`}`);
        }
        return fn(...values);
      }

      if (token.type === 'operator' && token.value === '(') {
        index++; // skip '('
        const result = parseExpression();
        if (!tokens[index] || tokens[index].value !== ')') {
          throw new Error('Missing closing parenthesis');
        }
        index++; // skip ')'
        return result;
      }

      if (token.type === 'operator' && token.value === '-') {
        index++; // unary minus
        return -parsePrimary();
      }

      throw new Error(`Unexpected token: ${JSON.stringify(token)}`);
    };

    const result = parseExpression();
    if (index < tokens.length) {
      throw new Error(`Unexpected trailing token: ${JSON.stringify(tokens[index])}`);
    }
    return result;
  }

  /**
   * Check an expression's syntax without knowing its variables.
   * @returns {{ ok: boolean, error: string|null, variables: string[] }}
   */
  static check(expression) {
    let tokens;
    try {
      tokens = markBuiltIns(this._tokenize(expression));
    } catch (error) {
      return { ok: false, error: error.message, variables: [] };
    }
    const variables = [...new Set(tokens.filter(t => t.type === 'variable').map(t => t.value))];
    if (tokens.length === 0) return { ok: false, error: 'Empty expression', variables };
    try {
      // Variables stand in as 1: only the shape of the expression is checked
      this._evaluateTokens(tokens.map(t => (t.type === 'variable' ? { type: 'number', value: 1 } : t)));
    } catch (error) {
      if (error.message !== 'Division by zero') return { ok: false, error: error.message, variables };
    }
    return { ok: true, error: null, variables };
  }

  /**
   * A formula of one variable, compiled once for many calls (a wave
   * shape's x): returns f(value) -> number|null, or null if the formula
   * is not well formed or names anything but `name`
   */
  static compile(expression, name = 'x') {
    const check = this.check(expression);
    if (!check.ok || check.variables.some(v => v !== name)) return null;
    const tokens = markBuiltIns(this._tokenize(expression));
    return (value) => {
      try {
        const n = this._evaluateTokens(tokens.map(t => (t.type === 'variable' ? { type: 'number', value } : t)));
        return Number.isFinite(n) ? n : null;
      } catch (error) {
        return null;
      }
    };
  }

  /**
   * Check if a value string contains a mathematical expression
   */
  static isExpression(value) {
    if (typeof value !== 'string') return false;
    // Check for math operators (but not just a negative number)
    return /[+\-*/()]/.test(value) && !(/^-?\d+\.?\d*$/.test(value));
  }
}

export { ExpressionEvaluator };
