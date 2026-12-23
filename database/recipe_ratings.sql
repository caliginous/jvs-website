-- Website recipe ratings.
-- Apply this to the website Postgres database after it has been provisioned.
-- Votes are keyed by the published Sanity recipe id. This does not alter the
-- legacy recipes table and it does not store a copy of the recipe.

CREATE TABLE IF NOT EXISTS recipe_ratings (
    recipe_id text NOT NULL,
    voter_key text NOT NULL,
    rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
    updated_at timestamptz NOT NULL DEFAULT NOW(),
    PRIMARY KEY (recipe_id, voter_key)
);
