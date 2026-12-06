#!/usr/bin/env bash
# Install: cp pre-commit-no-env.sh .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit
bad=$(git diff --cached --name-only | grep -E '(^|/)\.env($|\.)|\.pem$|id_rsa|cookies?\.(json|sqlite)$' || true)
if [ -n "$bad" ]; then
  echo "Blocked: secret-like files staged:"; echo "$bad"; exit 1
fi
