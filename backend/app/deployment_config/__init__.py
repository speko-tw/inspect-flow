"""使用單位部署設定檔（KD-77、`support-center` 規格）。"""

from app.deployment_config.loader import (
    ENV_VAR,
    DeploymentLogo,
    Issue,
    LoadedDeployment,
    evaluate_deployment_config,
    load_deployment_config,
)

__all__ = [
    "ENV_VAR",
    "DeploymentLogo",
    "Issue",
    "LoadedDeployment",
    "evaluate_deployment_config",
    "load_deployment_config",
]
