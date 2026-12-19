import json
from pathlib import Path

import yaml

TEMPLATE = Path(__file__).resolve().parent.parent / "template.yaml"


class CfnLoader(yaml.SafeLoader):
    pass


def _cfn_tag(loader, tag_suffix, node):
    if isinstance(node, yaml.ScalarNode):
        return {tag_suffix: loader.construct_scalar(node)}
    if isinstance(node, yaml.SequenceNode):
        return {tag_suffix: loader.construct_sequence(node, deep=True)}
    return {tag_suffix: loader.construct_mapping(node, deep=True)}


CfnLoader.add_multi_constructor("!", _cfn_tag)


def _load():
    return yaml.load(TEMPLATE.read_text(encoding="utf-8"), Loader=CfnLoader)


def _definition():
    tpl = _load()
    raw = tpl["Resources"]["OptimizerStateMachine"]["Properties"]["DefinitionString"]
    raw = (
        raw.replace("${OptimizerFunctionArn}", "arn:aws:lambda:ap-south-1:111111111111:function:f")
        .replace("${TableName}", "SeatingTable")
        .replace("${TaskTimeoutSeconds}", "150")
    )
    return json.loads(raw)


def test_state_machine_graph_is_consistent():
    d = _definition()
    states = d["States"]
    assert d["StartAt"] in states
    for name, st in states.items():
        if "Next" in st:
            assert st["Next"] in states, name
        for c in st.get("Catch", []):
            assert c["Next"] in states, name
        assert "Next" in st or st.get("End") or st["Type"] in ("Fail", "Succeed"), name


def test_task_timeout_is_int_and_exceeds_lambda_timeout():
    tpl = _load()
    lambda_default = tpl["Parameters"]["OptimizerTimeout"]["Default"]
    t = _definition()["States"]["RunOptimizer"]["TimeoutSeconds"]
    assert isinstance(t, int) and t > lambda_default


def test_retry_covers_only_lambda_service_errors():
    retry = _definition()["States"]["RunOptimizer"]["Retry"]
    errs = {e for r in retry for e in r["ErrorEquals"]}
    assert errs == {
        "Lambda.ServiceException",
        "Lambda.AWSLambdaException",
        "Lambda.SdkClientException",
        "Lambda.TooManyRequestsException",
    }


def test_mark_failed_is_safe():
    p = _definition()["States"]["MarkJobFailed"]["Parameters"]
    assert p["ConditionExpression"] == "#s IN (:queued, :running)"
    err_expr = p["ExpressionAttributeValues"][":err"]["S.$"]
    assert "Cause" not in err_expr


def test_api_key_is_never_exposed():
    tpl = _load()
    p = tpl["Parameters"]["ApiKey"]
    assert p["NoEcho"] is True and "Default" not in p
    assert "ApiKey" not in json.dumps(tpl["Outputs"])
    for name, res in tpl["Resources"].items():
        if res["Type"] != "AWS::Serverless::Function":
            continue
        env = res["Properties"].get("Environment", {}).get("Variables", {})
        for key, value in env.items():
            if "ApiKey" in json.dumps(value):
                assert name == "ApiFunction" and key == "API_KEY"


def test_table_is_retained():
    tbl = _load()["Resources"]["SeatingTable"]
    assert tbl["DeletionPolicy"] == "Retain"
    assert tbl["UpdateReplacePolicy"] == "Retain"


def test_cors_origins_split_on_commas(monkeypatch):
    monkeypatch.setenv("LOCAL_DEV", "true")
    monkeypatch.setenv("CORS_ALLOW_ORIGIN", "http://a.com, https://b.com,")
    from src.main import create_app

    app = create_app()
    mw = [m for m in app.user_middleware if m.cls.__name__ == "CORSMiddleware"]
    assert mw
    assert mw[0].kwargs["allow_origins"] == ["http://a.com", "https://b.com"]