"""Controlli di avvio: in produzione l'API non parte aperta."""

import pytest
from app import main


def test_production_requires_api_key(monkeypatch):
    monkeypatch.setattr(main.settings, "app_env", "production")
    monkeypatch.setattr(main.settings, "api_key", "")
    monkeypatch.setattr(main.settings, "cors_origins", "https://cfd.example.com")

    with pytest.raises(RuntimeError, match="API_KEY"):
        main.check_production_settings()


def test_production_rejects_wildcard_cors(monkeypatch):
    monkeypatch.setattr(main.settings, "app_env", "production")
    monkeypatch.setattr(main.settings, "api_key", "segreta")
    monkeypatch.setattr(main.settings, "cors_origins", "https://cfd.example.com,*")

    with pytest.raises(RuntimeError, match="CORS"):
        main.check_production_settings()


def test_development_allows_empty_configuration(monkeypatch):
    monkeypatch.setattr(main.settings, "app_env", "development")
    monkeypatch.setattr(main.settings, "api_key", "")
    monkeypatch.setattr(main.settings, "cors_origins", "")

    main.check_production_settings()


def test_production_requires_user_credentials(monkeypatch, tmp_path):
    monkeypatch.setattr(main.settings, "app_env", "production")
    monkeypatch.setattr(main.settings, "api_key", "segreta")
    monkeypatch.setattr(main.settings, "cors_origins", "https://cfd.example.com")
    monkeypatch.setattr(main.settings, "data_root", tmp_path)
    monkeypatch.setattr(main.settings, "auth_password", "")
    monkeypatch.setattr(main.settings, "auth_password_hash", "")

    with pytest.raises(RuntimeError, match="credenzial"):
        main.check_production_settings()


def test_valid_production_configuration_passes(monkeypatch, tmp_path):
    monkeypatch.setattr(main.settings, "app_env", "production")
    monkeypatch.setattr(main.settings, "api_key", "segreta")
    monkeypatch.setattr(main.settings, "cors_origins", "https://cfd.example.com")
    monkeypatch.setattr(main.settings, "data_root", tmp_path)
    monkeypatch.setattr(main.settings, "auth_password", "una-password-lunga")

    main.check_production_settings()
