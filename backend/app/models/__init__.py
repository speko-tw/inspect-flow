"""Registers every concrete model module on ``Base.metadata``.

Adding a new model only means importing its module here -- Alembic's
``env.py`` imports this package as a whole (see its own docstring)
so each model registers its table as a side effect of that import;
``env.py`` itself does not change when a model is added.
"""

from app.models.audit_log import AuditLog
from app.models.auth_session import AuthSession
from app.models.company import (
    Company,
    CompanyIdentifierReservation,
)
from app.models.company_contact import CompanyContact
from app.models.evidence import Evidence, EvidencePointLink, EvidenceVariant
from app.models.inspection_batch import InspectionBatch
from app.models.inspection_results import InspectionResult, ResultMeasurement
from app.models.inspection_task import (
    InspectionTask,
    TaskInspectionItem,
)
from app.models.login_counter import LoginCounter
from app.models.login_failure import LoginFailure
from app.models.mail_delivery import MailDelivery
from app.models.mail_notification import (
    MailGenerationFence,
    MailNotificationSettings,
    UserMailPreference,
)
from app.models.mail_token import MailRateSlot, MailToken
from app.models.module_permissions import (
    CreatorRoleSetting,
    PermissionBundle,
    PermissionBundlePermission,
    UserModuleDelegation,
    UserModulePermission,
)
from app.models.project import Project
from app.models.project_companies import ProjectCompany, ProjectCompanySet
from app.models.project_inspection_item_change import (
    ProjectInspectionItemChange,
)
from app.models.project_member import ProjectMember, ProjectMemberRole
from app.models.project_zone import (
    ProjectZone,
)
from app.models.reports import (
    Report,
    ReportCompanyRoleMapping,
    ReportEvent,
    ReportGenerationAttempt,
    ReportPhotoBlob,
    ReportPhotoReference,
    ReportSelection,
    ReportSequence,
    ReportSeries,
    ReportSnapshot,
    ReportTemplate,
    ReportTemplateVersion,
)
from app.models.role import Role, RolePermission
from app.models.setup_code import SetupCode
from app.models.sheet_records import (
    DeficiencyFollowUp,
    IdempotencyRequest,
    ResultDeficiency,
    ResultDraft,
)
from app.models.support_report import (
    SupportContent,
    SupportGate,
    SupportReceipt,
)
from app.models.task_corrections import TaskCorrection
from app.models.task_requirement_snapshot import (
    TaskRequirementSnapshot,
    TaskSnapshotEvidenceRequirement,
    TaskSnapshotMeasurementField,
    TaskSnapshotNumericStandard,
    TaskSnapshotPoint,
    TaskSnapshotTextStandard,
)
from app.models.template_suggestions import (
    TemplateSuggestion,
    TemplateSuggestionReview,
    TemplateSuggestionRevision,
    TemplateSuggestionTransition,
)
from app.models.template_system import (
    ProjectEvidenceRequirement,
    ProjectInspectionItem,
    ProjectInspectionPoint,
    ProjectMeasurementField,
    ProjectNumericStandard,
    ProjectTextStandard,
    TemplateCategory,
    TemplateEvidenceRequirement,
    TemplateInspectionPoint,
    TemplateItem,
    TemplateMeasurementField,
    TemplateNumericStandard,
    TemplateSystem,
    TemplateTextStandard,
)
from app.models.user import User
from app.models.user_invitation import UserInvitation
from app.models.user_password import UserPassword

__all__ = [
    "SupportContent",
    "SupportGate",
    "SupportReceipt",
    "MailDelivery",
    "MailRateSlot",
    "MailToken",
    "UserInvitation",
    "MailGenerationFence",
    "MailNotificationSettings",
    "Report",
    "ReportEvent",
    "ReportCompanyRoleMapping",
    "ReportGenerationAttempt",
    "ReportPhotoReference",
    "ReportPhotoBlob",
    "ReportSelection",
    "ReportSequence",
    "ReportSeries",
    "ReportSnapshot",
    "ReportTemplate",
    "ReportTemplateVersion",
    "TaskCorrection",
    "AuditLog",
    "AuthSession",
    "Company",
    "CompanyIdentifierReservation",
    "CompanyContact",
    "Evidence",
    "EvidencePointLink",
    "EvidenceVariant",
    "InspectionTask",
    "InspectionBatch",
    "DeficiencyFollowUp",
    "IdempotencyRequest",
    "ResultDeficiency",
    "ResultDraft",
    "InspectionResult",
    "ResultMeasurement",
    "ProjectInspectionItemChange",
    "ProjectZone",
    "TaskInspectionItem",
    "TaskRequirementSnapshot",
    "TaskSnapshotEvidenceRequirement",
    "TaskSnapshotMeasurementField",
    "TaskSnapshotNumericStandard",
    "TaskSnapshotPoint",
    "TaskSnapshotTextStandard",
    "LoginCounter",
    "LoginFailure",
    "CreatorRoleSetting",
    "PermissionBundle",
    "PermissionBundlePermission",
    "UserModuleDelegation",
    "UserModulePermission",
    "Project",
    "ProjectCompany",
    "ProjectCompanySet",
    "ProjectMember",
    "ProjectMemberRole",
    "Role",
    "RolePermission",
    "SetupCode",
    "User",
    "UserMailPreference",
    "UserPassword",
    "ProjectEvidenceRequirement",
    "ProjectInspectionItem",
    "ProjectInspectionPoint",
    "ProjectMeasurementField",
    "ProjectNumericStandard",
    "ProjectTextStandard",
    "TemplateSuggestion",
    "TemplateSuggestionRevision",
    "TemplateSuggestionReview",
    "TemplateSuggestionTransition",
    "TemplateCategory",
    "TemplateEvidenceRequirement",
    "TemplateInspectionPoint",
    "TemplateItem",
    "TemplateMeasurementField",
    "TemplateNumericStandard",
    "TemplateSystem",
    "TemplateTextStandard",
]
