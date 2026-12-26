"""查核規劃資料模型的相容匯出入口，由 T6 移除。

原本集中在此檔的模型已依責任拆到各自的模組；本檔只重新匯出，
讓既有的 ``app.models.inspection_planning`` 匯入路徑維持不變。
匯入順序與原本的類別定義順序一致，資料表的登記順序因此不變。
"""

# isort: off
from app.models.project_zone import ProjectZone
from app.models.inspection_plan import InspectionPlan
from app.models.inspection_task import InspectionTask, TaskInspectionItem
from app.models.task_requirement_snapshot import (
    TaskRequirementSnapshot,
    TaskSnapshotPoint,
    TaskSnapshotTextStandard,
    TaskSnapshotNumericStandard,
    TaskSnapshotMeasurementField,
    TaskSnapshotEvidenceRequirement,
)
from app.models.project_inspection_item_change import (
    ProjectInspectionItemChange,
)

# isort: on

__all__ = [
    "InspectionPlan",
    "InspectionTask",
    "ProjectInspectionItemChange",
    "ProjectZone",
    "TaskInspectionItem",
    "TaskRequirementSnapshot",
    "TaskSnapshotEvidenceRequirement",
    "TaskSnapshotMeasurementField",
    "TaskSnapshotNumericStandard",
    "TaskSnapshotPoint",
    "TaskSnapshotTextStandard",
]
