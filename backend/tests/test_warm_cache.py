import httpx

from tools.warm_cache import main


def test_warm_cache_reads_the_canonical_deployment_filter(monkeypatch, capsys):
    token = "test-operator-opaque-token"
    monkeypatch.setenv("HANARO_API_BASE_URL", "https://backend.example/")
    monkeypatch.setenv("HANARO_WARM_OPERATOR_TOKEN", token)

    def get(url, *, headers, timeout, follow_redirects, trust_env):
        assert str(url) == "https://backend.example/v1/interbank?limit=1"
        assert headers == {"Authorization": f"Bearer {token}"}
        assert timeout > 0
        assert not follow_redirects
        assert not trust_env
        return httpx.Response(200)

    monkeypatch.setattr(httpx, "get", get)
    assert main() == 0
    output = capsys.readouterr()
    assert "/v1/interbank 200" in output.out
    assert token not in output.out + output.err


def test_warm_cache_reports_failure_without_response_body(monkeypatch, capsys):
    monkeypatch.setenv("HANARO_API_BASE_URL", "https://backend.example")
    monkeypatch.setenv("HANARO_WARM_OPERATOR_TOKEN", "test-operator-opaque-token")
    monkeypatch.setattr(httpx, "get", lambda *args, **kwargs: httpx.Response(503, text="private-response-body"))
    assert main() == 1
    output = capsys.readouterr()
    assert "/v1/interbank 503" in output.err
    assert "private-response-body" not in output.out + output.err
