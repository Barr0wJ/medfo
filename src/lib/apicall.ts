
export type Result<T> = {
  query: string;
  total: number;
  results: T[];
};

export class apiCallError extends globalThis.Error {
  constructor(
    public readonly status: number,
    public readonly url: string,
    details: string,
  ) {
    super(details);
    this.name = "apiCallError";
  }
}

type SemanticScholarApiAuthor = {
  authorId?: string | null;
  name?: string | null;
};

export type Paper = {
  paperId?: string | null;
  title?: string | null;
  year?: number | null;
  venue?: string | null;
  abstract?: string | null;
  url?: string | null;
  authors?: SemanticScholarApiAuthor[];
  externalIds?: Record<string, string | number> | null;
};


export async function searchSemanticScholar(
  query: string,
  limit = 10
): Promise<Result<Paper>> {
  const cleanQuery = query.trim();

  if (!cleanQuery) {
    throw new globalThis.Error("Query parameter 'q' is required");
  }

  const safeLimit = normalizeLimit(limit);
  const url = new URL("https://api.semanticscholar.org/graph/v1/paper/search");
  url.searchParams.set("query", cleanQuery);
  url.searchParams.set("limit", String(safeLimit));
  url.searchParams.set(
    "fields",
    "paperId,title,abstract,year,authors,venue,url,externalIds"
  );

  const apiKey = process.env.APIKEY;
  const requestHeaders = {
    ...(apiKey ? { "x-api-key": apiKey } : {}),
    Accept: "application/json",
  };

  const response = await fetch(url.toString(), {
    headers: requestHeaders,
  });

  if (!response.ok) {
    const details = await response.text();

    console.error("Semantic Scholar request failed:", {
      url: url.toString(),
      status: response.status,
      details,
    });

    throw new apiCallError(
      response.status,
      url.toString(),
      details,
    );
  }

  const data = await response.json();
  const results: Paper[] = data.data ?? [];

  return {
    query: cleanQuery,
    total: typeof data.total === "number" ? data.total : results.length,
    results
  };
}

type EuropePMCAuthor = {
  fullName?: string;
  firstName?: string;
  lastName?: string;
  authorId?: { type?: string; value?: string } | string;
};

type EuropePMCPaper = {
  id?: string | null;
  source?: string | null;
  pmid?: string | null;
  pmcid?: string | null;
  doi?: string | null;
  title?: string | null;
  pubYear?: string | null;
  journalInfo?: {
    yearOfPublication?: number | null;
    journal?: { title?: string | null };
  } | null;
  journalTitle?: string;
  abstractText?: string | null;
  authorList?: { author?: EuropePMCAuthor[] } | null;
};

const htmlEntities: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  hellip: "...",
  ldquo: '"',
  lsquo: "'",
  lt: "<",
  mdash: "-",
  nbsp: " ",
  ndash: "-",
  quot: '"',
  rdquo: '"',
  rsquo: "'",
};

function normalizeLimit(limit: number): number {
  return Math.max(1, Math.min(Number(limit) || 10, 20));
}

function normalizeText(value: string | null | undefined): string | null {
  if (!value) return null;

  const decoded = value.replace(
    /&(#x[\da-f]+|#\d+|[a-z]+);/gi,
    (entity, code: string) => {
      if (code.startsWith("#x") || code.startsWith("#X")) {
        return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
      }
      if (code.startsWith("#")) {
        return String.fromCodePoint(Number.parseInt(code.slice(1), 10));
      }
      return htmlEntities[code.toLowerCase()] ?? entity;
    },
  );

  return decoded
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim() || null;
}

export async function searchEuropePMC(
  query: string,
  limit = 10,
): Promise<Result<Paper>> {
  const cleanQuery = query.trim();

  if (!cleanQuery) {
    throw new globalThis.Error("Query parameter 'q' is required");
  }

  const url = new URL("https://www.ebi.ac.uk/europepmc/webservices/rest/search");
  url.search = new URLSearchParams({
    query: cleanQuery,
    format: "json",
    resultType: "core",
    pageSize: String(normalizeLimit(limit)),
  }).toString();

  const response = await fetch(url);

  if (!response.ok) {
    const details = await response.text();
    throw new apiCallError(response.status, url.toString(), details);
  }

  const data = await response.json();
  const results: Paper[] = (data.resultList?.result ?? []).map(
    (paper: EuropePMCPaper) => {
      const pmid = paper.pmid;
      const pmcid = paper.pmcid;
      const doi = paper.doi;
      const externalIds = {
        ...(doi && { DOI: doi }),
        ...(pmid && { PubMed: pmid }),
        ...(pmcid && { PMC: pmcid }),
      };

      return {
        paperId: paper.source && paper.id
          ? `${paper.source}:${paper.id}`
          : pmid ?? pmcid ?? doi ?? null,
        title: normalizeText(paper.title),
        year: Number(paper.pubYear ?? paper.journalInfo?.yearOfPublication) || null,
        venue: normalizeText(
          paper.journalTitle ?? paper.journalInfo?.journal?.title,
        ),
        abstract: normalizeText(paper.abstractText),
        url: pmid
          ? `https://europepmc.org/article/MED/${pmid}`
          : pmcid
            ? `https://europepmc.org/article/PMC/${pmcid}`
            : doi
              ? `https://doi.org/${doi}`
              : null,
        authors: (paper.authorList?.author ?? []).map((author) => ({
          authorId:
            typeof author.authorId === "string"
              ? author.authorId
              : author.authorId?.value ?? null,
          name:
            normalizeText(
              [author.firstName, author.lastName].filter(Boolean).join(" ") ||
                author.fullName,
            ) ?? "Unknown author",
        })),
        externalIds: Object.keys(externalIds).length > 0 ? externalIds : null,
      };
    },
  );

  return {
    query: cleanQuery,
    total: typeof data.hitCount === "number" ? data.hitCount : results.length,
    results,
  };
}