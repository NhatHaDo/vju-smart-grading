"""Any teacher may set up answer-sheet templates; only the owner changes them."""
import json
from pathlib import Path

import pytest

from app.api.v1.routes import custom_forms

SRC = Path(__file__).parent.parent / "data" / "shared_templates" / "sheet_40tn_dungsai.areas.json"


@pytest.fixture(autouse=True)
def forms_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(custom_forms, "_FORMS_DIR", tmp_path / "custom_forms")


def _save(client, uid, name, **extra):
    body = {"name": name, "areas": json.loads(SRC.read_text(encoding="utf-8")),
            "pageDimensions": [1000, 1414], **extra}
    return client.put("/api/v1/custom-forms/compile", json=body, headers=client.headers_for(uid))


def test_teacher_can_create_and_manage_own_template(client):
    made = _save(client, 1, "Phiếu của tôi")
    assert made.status_code == 200, made.text
    tid, h = made.json()["id"], client.headers_for(1)

    assert _save(client, 1, "Phiếu mới", template_id=tid).status_code == 200
    assert client.put(f"/api/v1/custom-forms/{tid}/rename", json={"name": "Khác"}, headers=h).status_code == 200
    assert client.post(f"/api/v1/custom-forms/{tid}/duplicate", headers=h).status_code == 200
    assert client.delete(f"/api/v1/custom-forms/{tid}", headers=h).status_code == 200


def test_other_teacher_cannot_touch_it(client):
    tid, h = _save(client, 1, "Phiếu A").json()["id"], client.headers_for(2)

    assert _save(client, 2, "Chiếm", template_id=tid).status_code == 404
    assert client.put(f"/api/v1/custom-forms/{tid}/rename", json={"name": "x"}, headers=h).status_code == 404
    assert client.post(f"/api/v1/custom-forms/{tid}/duplicate", headers=h).status_code == 404
    assert client.delete(f"/api/v1/custom-forms/{tid}", headers=h).status_code == 404


def test_names_giving_the_same_file_name_do_not_overwrite(client):
    first, second = _save(client, 1, "Đề").json(), _save(client, 1, "Đá").json()
    assert first["id"] != second["id"]
    assert first["file_path"] != second["file_path"]
    assert first["areas_path"] != second["areas_path"]
    # saving one again keeps its own files
    again = _save(client, 1, "Đá", template_id=second["id"]).json()
    assert again["file_path"] != first["file_path"]


def test_viewer_is_refused(client):
    from app.database import get_db
    from app.main import app
    from app.models.user import User

    db = next(app.dependency_overrides[get_db]())
    db.get(User, 2).role = "viewer"
    db.commit()
    assert _save(client, 2, "Phiếu").status_code == 403
