import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('GITHUB_TOKEN is not set; skipping public GitHub data fetch.');
  process.exit(0);
}

const config = JSON.parse(await readFile(resolve(here, 'config.json'), 'utf8'));
const username = process.env.GITHUB_USERNAME || config.username;
const end = new Date();
const start = new Date(end);
start.setUTCFullYear(start.getUTCFullYear() - 1);
const query = `
  query ProfileData($login: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $login) {
      login
      followers(first: 1) { totalCount }
      starredRepositories(first: 1) { totalCount }
      repositories(first: 100, ownerAffiliations: OWNER, privacy: PUBLIC) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes {
          name
          languages(first: 100, orderBy: { field: SIZE, direction: DESC }) {
            edges { size node { name } }
          }
        }
      }
      contributionsCollection(from: $from, to: $to) {
        totalCommitContributions
        totalPullRequestContributions
        totalIssueContributions
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays { date contributionCount weekday }
          }
        }
      }
    }
  }
`;
const nextRepositoryPageQuery = `
  query RepositoryLanguages($login: String!, $after: String!) {
    user(login: $login) {
      repositories(first: 100, after: $after, ownerAffiliations: OWNER, privacy: PUBLIC) {
        pageInfo { hasNextPage endCursor }
        nodes {
          name
          languages(first: 100, orderBy: { field: SIZE, direction: DESC }) {
            edges { size node { name } }
          }
        }
      }
    }
  }
`;

const data = await graphQL(query, {
  login: username,
  from: start.toISOString(),
  to: end.toISOString()
});
if (!data.user) {
  throw new Error(`GitHub user "${username}" was not found or is not accessible.`);
}

const user = data.user;
const contributions = user.contributionsCollection;
const repositories = [...user.repositories.nodes];
let pageInfo = user.repositories.pageInfo;
while (pageInfo.hasNextPage) {
  const nextPage = await graphQL(nextRepositoryPageQuery, {
    login: username,
    after: pageInfo.endCursor
  });
  if (!nextPage.user) throw new Error(`GitHub user "${username}" disappeared during pagination.`);
  repositories.push(...nextPage.user.repositories.nodes);
  pageInfo = nextPage.user.repositories.pageInfo;
}
const languages = {};
for (const repository of repositories) {
  for (const edge of repository.languages.edges) {
    languages[edge.node.name] = (languages[edge.node.name] || 0) + edge.size;
  }
}

const output = {
  fetchedAt: end.toISOString(),
  username: user.login,
  followers: user.followers.totalCount,
  stars: user.starredRepositories.totalCount,
  repos: user.repositories.totalCount,
  commits: contributions.totalCommitContributions,
  pullRequests: contributions.totalPullRequestContributions,
  issues: contributions.totalIssueContributions,
  totalContributions: contributions.contributionCalendar.totalContributions,
  contributionDays: contributions.contributionCalendar.weeks.flatMap((week) => week.contributionDays),
  languages
};
const outputPath = resolve(here, 'data', 'github.json');
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`);
console.log(`Saved public GitHub data for ${user.login} to profile/data/github.json.`);

async function graphQL(document, variables) {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'profile-cards-generator'
    },
    body: JSON.stringify({ query: document, variables })
  });
  if (!response.ok) {
    throw new Error(`GitHub GraphQL request failed (${response.status}): ${await response.text()}`);
  }
  const result = await response.json();
  if (result.errors?.length) {
    throw new Error(`GitHub GraphQL error: ${result.errors.map((error) => error.message).join('; ')}`);
  }
  return result.data;
}

