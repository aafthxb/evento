"""Hardened JWT authentication enforcing is_active and Profile.token_version revocation."""
from __future__ import annotations

from ninja_jwt.authentication import JWTAuth
from ninja_jwt.tokens import RefreshToken


def mint_token_pair(user) -> tuple[str, str]:
    """Issue a (access, refresh) JWT pair bound to the user's current token_version."""
    version = int(getattr(user, "token_version", 1) or 1)
    refresh = RefreshToken.for_user(user)
    refresh["tv"] = version
    access = refresh.access_token
    access["tv"] = version
    return str(access), str(refresh)


def mint_access_from_refresh(refresh_token: RefreshToken, user) -> str:
    """Issue a new access JWT carrying the user's current token_version."""
    version = int(getattr(user, "token_version", 1) or 1)
    access = refresh_token.access_token
    access["tv"] = version
    return str(access)


class PassiffyJWTAuth(JWTAuth):
    """JWTAuth enforcing active account status and token_version match on every request."""

    def authenticate(self, request, token):
        user = super().authenticate(request, token)
        if user is None or not getattr(user, "is_active", False):
            return None
        try:
            validated_token = self.get_validated_token(token)
        except Exception:
            return None
        claim_tv = validated_token.get("tv", 1)
        try:
            token_version = int(claim_tv)
        except (TypeError, ValueError):
            return None
        current_tv = int(getattr(user, "token_version", 1) or 1)
        if token_version != current_tv:
            return None
        return user
