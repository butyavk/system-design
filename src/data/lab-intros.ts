import type recordings from './lab-recordings.json';

// The summary compares two completed recordings. The walkthrough keeps all steps and metrics.
type Pair = [string, string];
interface Intro {
  question: Pair;
  /** The walkthrough tells another story than the lab at the top of the page. */
  film?: Pair;
  before: Pair;
  after: Pair;
  takeaway: Pair;
  metrics: number[];
  alternative?: number;
}

export const intros: Record<keyof typeof recordings, Intro> = {
  'ticket-oversell': {
    question: ['Does the sales counter match the number of tickets?', 'Совпадает ли счётчик продаж с числом билетов?'],
    before: ['Read then write', 'Чтение перед записью'], after: ['Conditional update', 'Условное обновление'], metrics: [0, 1, 2],
    takeaway: ['Compare issued tickets with the counter used to admit the next buyer. Count refusals separately.', 'Сравните число выданных билетов со счётчиком, по которому принимают следующего покупателя. Отдельно посчитайте отказы.'],
  },
  'cache-stampede': {
    question: ['What happens to the database when the ready copy of a page expires?', 'Что будет с базой, когда готовая копия страницы устареет?'],
    before: ['Unprotected', 'Без защиты'], after: ['Lease', 'Аренда'], metrics: [0, 2, 3],
    takeaway: ['One application instance refills the cache. With the same peak of four running queries, the queue is shorter and the errors on other items are gone.', 'Кэш заполняет один экземпляр приложения. При том же пике в четыре запроса очередь стала короче, а ошибки по другим товарам исчезли.'],
  },
  'chat-delivery': {
    question: ['Why did one message arrive twice and two never arrive?', 'Почему одно сообщение пришло дважды, а два не пришли?'],
    before: ['Retry', 'Повтор'], after: ['Unique ID', 'Уникальный ID'], metrics: [0, 1, 2],
    takeaway: ['The server recognises the message ID and returns the existing row. Two attempts produce one message.', 'Сервер узнаёт ID сообщения и возвращает номер существующей записи. Две попытки дают одно сообщение.'],
  },
  'consistent-hashing': {
    question: ['How many pages change servers when a fifth server joins?', 'Сколько страниц сменят сервер, когда подключат пятый?'],
    before: ['Modulo', 'Остаток'], after: ['Ring', 'Кольцо'], metrics: [0, 1], alternative: 2,
    takeaway: ['With 128 tokens per node, the ring moves only keys claimed by the new node. Changing the divisor reshuffles most keys.', 'На кольце со 128 токенами на узел переезжают только ключи нового узла. Смена делителя перераспределяет большинство ключей.'],
  },
  'dual-write-outbox': {
    question: ['How can a saved order never reach shipping?', 'Почему доставка может не узнать о записанном заказе?'],
    before: ['Two writes', 'Две записи'], after: ['Outbox + ID', 'Outbox + ID'], metrics: [0, 1, 3], alternative: 2,
    takeaway: ['Saving the event with the order prevents gaps. Checking its ID protects against a second shipment on redelivery.', 'Событие сохраняется вместе с заказом и не теряется при сбое. Проверка ID защищает от повторной отправки.'],
  },
  'idempotent-provider': {
    question: ['Why can one order bring two couriers?', 'Почему на один заказ могут приехать два курьера?'],
    before: ['No key', 'Без ключа'], after: ['Order key', 'Ключ заказа'], metrics: [0, 1, 2, 3, 4],
    takeaway: ['The same replies arrived late. A stable key let the provider return the original dispatch on every retry.', 'Опоздали те же ответы. С постоянным ключом провайдер при каждом повторе возвращал номер исходного вызова.'],
  },
  'kafka-partitions': {
    question: ['Why do orders wait when most workers are free?', 'Почему заказы ждут, когда большинство работников свободно?'],
    before: ['One key', 'Один ключ'], after: ['Four keys', 'Четыре ключа'], metrics: [0, 1, 3],
    takeaway: ['Splitting one key across four partitions cuts lag, but orders from the store can now arrive out of sequence.', 'Четыре партиции обрабатывают заказы параллельно. Отставание сокращается, но порядок заказов магазина может нарушиться.'],
  },
  'kubernetes-rollout': {
    question: ['Will users see errors while three copies of the service are replaced?', 'Увидят ли пользователи ошибки, пока заменяют три копии сервиса?'],
    before: ['No probes', 'Без проверок'], after: ['Probes + drain', 'Проверки + drain'], metrics: [0, 1, 2],
    takeaway: ['Readiness keeps cold pods out of the Service, and preStop plus a graceful drain let old pods finish their requests. The rollout takes longer, but no request fails.', 'Readiness не пускает непрогретые копии в Service, а preStop и плавное завершение дают старым копиям доработать запросы. Выкатка длится дольше, но ни один запрос не падает.'],
  },
  'load-balancing': {
    question: ['What happens to people when one server in three slows down?', 'Что будет с людьми, если один сервер из трёх замедлится?'],
    before: ['Round robin', 'По кругу'], after: ['Least outstanding', 'Меньше всего незавершённых'], metrics: [0, 1, 2, 3, 4, 5],
    takeaway: ['Round robin keeps sending every third request to the slow backend, so its queue grows until requests time out. Counting unfinished requests steers traffic away from it.', 'Круговой обход продолжает слать каждый третий запрос на медленный сервер, и очередь там растёт до тайм-аутов. Подсчёт незавершённых запросов уводит трафик от него.'],
  },
  'news-feed-fan-out': {
    question: ['Why can a celebrity’s post delay your friend’s post?', 'Почему пост знаменитости задерживает пост друга?'],
    before: ['On write', 'При записи'], after: ['Hybrid', 'Гибрид'], metrics: [0, 1],
    takeaway: ['Merging celebrity posts when readers open the feed frees workers for ordinary posts. Opening the feed takes longer.', 'Если добавлять посты знаменитостей при чтении, воркеры быстрее разносят обычные посты. Сама лента открывается медленнее.'],
  },
  'queues-back-pressure': {
    question: ['The queue never says no. So why do most people wait for nothing?', 'Очередь никому не отказывает. Почему большинство ждёт зря?'],
    before: ['No limit', 'Без лимита'], after: ['Limited', 'С лимитом'], metrics: [0, 2, 3],
    takeaway: ['A full bounded queue rejects new work early. Fewer jobs get in, but admitted jobs finish sooner.', 'Заполненная очередь с лимитом сразу отклоняет новые задачи. Принятых задач меньше, зато они завершаются быстрее.'],
  },
  'rate-limiter': {
    question: ['How does a bot get 48 requests through almost at once when the limit is 12 a second?', 'Как бот почти разом проводит 48 запросов при лимите 12 в секунду?'],
    film: ['How does a bot get 24 requests past a limit of 12 a second?', 'Как бот протаскивает 24 запроса мимо лимита 12 в секунду?'],
    before: ['Fixed', 'Фикс. окно'], after: ['Sliding', 'Скользящее'], metrics: [0, 1],
    takeaway: ['A fixed window resets at the boundary. A sliding window still counts requests from just before it.', 'На границе фиксированного окна счётчик обнуляется. Скользящее окно продолжает учитывать запросы за последнюю секунду.'],
  },
  'replication-lag': {
    question: ['Why does the old profile name return after saving?', 'Почему после сохранения снова видно старое имя?'],
    before: ['Any replica', 'Любая реплика'], after: ['Write LSN', 'С LSN'], metrics: [0, 2],
    takeaway: ['The write position tells the client which replicas are behind. Reading from the primary avoids stale results at the cost of extra load.', 'Позиция записи показывает, успела ли реплика применить изменение. Чтение с основного узла даёт свежие данные и повышает нагрузку на него.'],
  },
  'retry-storm': {
    question: ['The server is back. Why is the service still down?', 'Сервер ожил. Почему сервис всё лежит?'],
    before: ['Retries', 'Повторы'], after: ['Budget', 'Бюджет'], metrics: [0, 1, 3],
    takeaway: ['Each retry competes with new requests. A retry budget frees capacity for recovery, though some callers fail sooner.', 'Повторы конкурируют с новыми запросами. Бюджет повторов освобождает ресурсы для восстановления, хотя часть клиентов раньше получает отказ.'],
  },
  'seam-lab': {
    question: ['Can the same money be spent eight times?', 'Можно ли восемь раз потратить одни и те же деньги?'],
    before: ['Atomic', 'Атомарно'], after: ['Split', 'Раздельно'], metrics: [0, 2],
    takeaway: ['Separate checks can all see the original balance. Checking and deducting in one operation prevents overspending.', 'При раздельной проверке несколько запросов видят один и тот же остаток. Проверка и списание за одну операцию защищают от перерасхода.'],
  },
  'video-premiere-cdn': {
    question: ['Whose video freezes when one of three servers goes down?', 'У кого остановится видео, если выключится один узел из трёх?'],
    film: ['What happens at a premiere when the edge caches are empty?', 'Что будет на премьере, если кэши узлов пустые?'],
    before: ['Cold cache', 'Холодный кэш'], after: ['Coalesced', 'Объединение'], metrics: [0, 2, 3],
    takeaway: ['Sharing one in-flight fetch per segment on each edge node keeps simultaneous viewers from flooding the origin.', 'На каждом узле зрители делят одну загрузку сегмента. На исходный сервер приходит меньше одновременных запросов.'],
  },
};
