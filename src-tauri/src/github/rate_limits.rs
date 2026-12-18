use serde::Deserialize;

use super::Cli;
use crate::models::{RateLimit, RateLimits};

#[derive(Deserialize)]
struct RateLimitResponse {
    resources: RateLimitResources,
}

#[derive(Deserialize)]
struct RateLimitResources {
    core: RateLimit,
    graphql: RateLimit,
}

impl From<RateLimitResponse> for RateLimits {
    fn from(response: RateLimitResponse) -> Self {
        Self {
            rest: response.resources.core,
            graphql: response.resources.graphql,
        }
    }
}

pub(crate) fn get_rate_limits() -> Result<RateLimits, String> {
    Cli::find()?
        .get::<RateLimitResponse>("rate_limit")
        .map(Into::into)
}

#[cfg(test)]
mod tests;
